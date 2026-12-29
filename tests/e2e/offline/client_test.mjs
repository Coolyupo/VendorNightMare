// Exercises live/lib.mjs (TLS proxy, session client, WebSocket client, redaction) against a small
// local server, and packages the fixture charts. No cluster involved.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.AKUMA_E2E_CLIENT_TEST) {
  // Node reads NODE_EXTRA_CA_CERTS only at startup, so the test runs in a child process, as in run.sh.
  const directory = mkdtempSync(join(tmpdir(), 'akuma-e2e-client-'));
  let code = 1;
  try {
    const cert = join(directory, 'tls-cert.pem');
    const made = spawnSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', join(directory, 'tls-key.pem'), '-out', cert
    ], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(made.stderr);
    code = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      stdio: 'inherit',
      timeout: 60000,
      env: { ...process.env, AKUMA_E2E_CLIENT_TEST: '1', AKUMA_E2E_STATE: directory, NODE_EXTRA_CA_CERTS: cert }
    }).status ?? 1;
  } finally {
    rmSync(directory, { recursive: true });
  }
  process.exit(code);
}

const { Session, check, cleanup, equal, ok, readState, redact, run, scenario, secret, stateDir, tlsProxy, tryKubectl, until, writeState } = await import('../live/lib.mjs');
const { buildRepository } = await import('../live/charts.mjs');
const { pod } = await import('../live/fixtures.mjs');

/** A stand-in for the gateway: just enough behaviour to notice a broken client. */
function gateway() {
  const sockets = new Set();
  const authorized = req => req.headers.cookie === 'akuma_session=token-value';
  const server = createServer((req, res) => {
    const send = (status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
    if (req.url === '/auth/login') return send(200, { user: { username: 'alice' }, csrfToken: 'csrf-value' }, { 'set-cookie': 'akuma_session=token-value; HttpOnly; Secure; SameSite=Lax' });
    if (!authorized(req)) return send(401, {});
    if (req.method !== 'GET' && req.headers['x-csrf-token'] !== 'csrf-value') return send(403, {});
    send(200, { url: req.url, origin: req.headers.origin ?? null, type: req.headers['content-type'] ?? null });
  });
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    const refuse = status => socket.end(`HTTP/1.1 ${status} Refused\r\ncontent-length: 0\r\n\r\n`);
    if (!req.headers.origin?.startsWith('https://localhost')) return refuse(403);
    if (!authorized(req)) return refuse(401);
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const protocol = req.headers['sec-websocket-protocol'];
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n${protocol ? `sec-websocket-protocol: ${protocol}\r\n` : ''}\r\n`);
    sockets.add(socket);
    // Echoes short masked frames unmasked.
    socket.on('data', frame => {
      const length = frame[1] & 127, mask = frame.subarray(2, 6);
      const payload = Buffer.from(frame.subarray(6, 6 + length)).map((b, i) => b ^ mask[i % 4]);
      if ((frame[0] & 15) < 8) socket.write(Buffer.concat([Buffer.from([frame[0], length]), payload]));
    });
  });
  /** Sends a close frame with code 1008, as the gateway does on revocation. */
  const revoke = () => sockets.forEach(s => s.end(Buffer.from([0x88, 2, 0x03, 0xf0])));
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, revoke })));
}

await scenario('client', async () => {
  const upstream = await gateway();
  const proxy = await tlsProxy(0, upstream.port);
  cleanup(() => proxy.close());
  const session = new Session(`https://localhost:${proxy.port}`);

  await check('requests carry cookie, CSRF token and Origin, and single headers can be left out', async () => {
    equal((await session.request('GET', '/x')).status, 401, 'before login');
    equal((await session.login('alice', 'pw')).status, 200, 'login');
    const res = await session.k8s('POST', '/api', { a: 1 });
    equal(res.json, { url: '/k8s/clusters/local/api', origin: session.base, type: 'application/json' }, 'request seen by the server');
    equal((await session.k8s('POST', '/api', { a: 1 }, { 'x-csrf-token': null })).status, 403, 'without the CSRF token');
    equal((await session.request('GET', '/x', undefined, { origin: null })).json.origin, null, 'without Origin');
  });
  await check('handshake reports accepted and refused upgrades', async () => {
    equal([
      await session.handshake('/ws'),
      await session.handshake('/ws', { from: 'https://evil.example' }),
      await session.handshake('/ws', { from: null }),
      await new Session(session.base).handshake('/ws')
    ], [101, 403, 403, 401], 'statuses');
  });
  await check('WebSockets exchange text and binary messages and report the close code', async () => {
    const socket = await session.socket('/ws', ['v5.channel.k8s.io']);
    equal(socket.ws.protocol, 'v5.channel.k8s.io', 'subprotocol');
    socket.ws.send('text');
    await until('the text echo', () => socket.messages.includes('text'), 5, 20);
    socket.ws.send(Buffer.from('\0bin'));
    await until('the binary echo', () => socket.messages.some(m => Buffer.isBuffer(m) && m.equals(Buffer.from('\0bin'))), 5, 20);
    upstream.revoke();
    await until('the close', () => socket.closed, 5, 20);
    equal(socket.closed.code, 1008, 'close code');
  });
  await check('a refused WebSocket is an error', async () => {
    const error = await new Session(session.base).socket('/ws').catch(e => e);
    ok(error instanceof Error, 'it opened');
  });
  await check('secrets are redacted', () => {
    const text = redact(`${secret('pass-word')} csrf-value token-value akuma_session=abc; Bearer eyJ.a-b -----BEGIN KEY-----\nx\n-----END KEY-----`);
    ok(!/pass-word|csrf-value|token-value|abc|eyJ|x\n/.test(text), text);
  });
  await check('state is private and survives', () => {
    writeState({ passwords: { a: 'from-state' } });
    equal(readState().passwords.a, 'from-state', 'password');
    equal(run('stat', ['-c', '%a', join(stateDir, 'state.json')]).stdout.trim(), '600', 'mode');
    equal(redact('from-state'), '[redacted]', 'redaction of loaded passwords');
  });
  await check('kubectl cannot be called without an explicit cluster', () => {
    let error;
    try {
      tryKubectl(['version']);
    } catch (e) {
      error = e;
    }
    ok(/run this through/.test(error?.message), 'it was called');
  });
  await check('fixture Pods keep to the restricted level', () => {
    const { spec } = pod('ns', 'name', ['true']);
    ok(spec.securityContext.runAsNonRoot && spec.containers[0].securityContext.capabilities.drop.includes('ALL'), 'not restricted');
  });

  await check('the fixture charts package into a repository with digests', () => {
    const files = buildRepository();
    equal(Object.keys(files), ['cluster-scoped-1.0.0.tgz', 'cross-namespace-1.0.0.tgz', 'demo-1.0.0.tgz', 'demo-2.0.0.tgz', 'index.yaml'], 'files');
    const index = files['index.yaml'].toString();
    for (const [name, data] of Object.entries(files)) {
      if (name.endsWith('.tgz')) ok(index.includes(createHash('sha256').update(data).digest('hex')), `${name} has no matching digest`);
    }
    // A ConfigMap holds at most 1 MiB.
    ok(Object.values(files).reduce((n, f) => n + f.length, 0) < 500000, 'too large for a ConfigMap');
    for (const [name, data] of Object.entries(files)) writeFileSync(join(stateDir, name), data);
    const render = (chart, ...args) => run('helm', ['template', 'rel', join(stateDir, chart), '-n', 'team-a', ...args]);
    const names = out => [...out.matchAll(/^kind: (\w+)[\s\S]*?^ {2}name: (\S+)/gm)].map(m => `${m[1]}/${m[2]}`).sort();
    equal(names(render('demo-1.0.0.tgz', '--set', 'color=blue').stdout), ['ConfigMap/rel-extra', 'ConfigMap/rel-main'], 'demo 1.0.0');
    equal(names(render('demo-2.0.0.tgz', '--set', 'color=blue').stdout), ['ConfigMap/rel-main'], 'demo 2.0.0');
    ok(render('demo-1.0.0.tgz', '--set', 'color=green').code !== 0, 'the schema accepts any color');
    equal(names(render('cluster-scoped-1.0.0.tgz').stdout), ['ClusterRole/rel-escape', 'ConfigMap/rel-allowed'], 'cluster-scoped');
    ok(/name: rel-escape\n {2}namespace: team-b/.test(render('cross-namespace-1.0.0.tgz').stdout), 'cross-namespace stays inside');
  });
});
