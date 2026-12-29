// Shared helpers for the live scenarios. Everything talks to the cluster selected by run.sh.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { connect, createServer as createTcpServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer as createTlsServer } from 'node:tls';
import { fileURLToPath } from 'node:url';

export { sleep };
export const root = fileURLToPath(new URL('../../..', import.meta.url));
export const E2E_NAMESPACE = 'akuma-e2e';
export const SYSTEM_NAMESPACE = 'platform-system';
export const LOCAL = '/k8s/clusters/local';
export const BUSYBOX = process.env.AKUMA_E2E_BUSYBOX_IMAGE;
const port = Number(process.env.AKUMA_E2E_PORT || 9443);
export const origin = `https://localhost:${port}`;
export const stateDir = process.env.AKUMA_E2E_STATE;

// ---- output -------------------------------------------------------------------------------------

const secrets = new Set();
/** Marks a value that must never be printed. */
export function secret(value) {
  if (value) secrets.add(value);
  return value;
}
export function redact(text) {
  let out = String(text);
  for (const value of secrets) out = out.replaceAll(value, '[redacted]');
  return out
    .replace(/(akuma_session=)[^;\s"']+/g, '$1[redacted]')
    .replace(/(Bearer\s+)[\w.~+/-]+=*/gi, '$1[redacted]')
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, '[redacted PEM]');
}
export const log = text => console.log(redact(text));

let passed = 0;
const failures = [];
/** Runs one named assertion. A failure is recorded and the scenario continues. */
export async function check(name, body) {
  try {
    const detail = await body();
    passed++;
    log(`PASS ${name}${typeof detail === 'string' ? ` (${detail})` : ''}`);
    return true;
  } catch (e) {
    failures.push(name);
    log(`FAIL ${name}: ${e.message}`);
    return false;
  }
}
const cleanups = [];
/** Registers removal of something this run created. Runs in reverse order, also after failures. */
export const cleanup = body => cleanups.push(body);
/** Runs a scenario and its cleanups, then exits. */
export async function scenario(name, body) {
  log(`== ${name}`);
  try {
    await body();
  } catch (e) {
    failures.push('aborted');
    log(`FAIL ${name} aborted: ${e.message}`);
  }
  for (const undo of cleanups.reverse()) {
    try {
      await undo();
    } catch (e) {
      failures.push('cleanup');
      log(`FAIL cleanup: ${e.message}`);
    }
  }
  log(`== ${name}: ${passed} passed, ${failures.length} failed`);
  process.exit(failures.length || !passed ? 1 : 0);
}
export function equal(actual, expected, what = 'value') {
  const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
}
export function ok(condition, message) {
  if (!condition) throw new Error(message);
}
/** Polls until `body` returns something truthy. Errors count as "not yet". */
export async function until(what, body, seconds = 60, interval = 1000) {
  const end = Date.now() + seconds * 1000;
  let last = '';
  for (;;) {
    try {
      const value = await body();
      if (value) return value;
      last = '';
    } catch (e) {
      last = `: ${e.message}`;
    }
    if (Date.now() > end) throw new Error(`timed out after ${seconds}s waiting for ${what}${last}`);
    await sleep(interval);
  }
}

// ---- state kept between commands (mode 0600, outside the repository) ----------------------------

const stateFile = () => join(stateDir, 'state.json');
export function readState() {
  const text = existsSync(stateFile()) ? readFileSync(stateFile(), 'utf8') : '';
  const state = text ? JSON.parse(text) : {};
  Object.values(state.passwords || {}).forEach(secret);
  return state;
}
export function writeState(state) {
  writeFileSync(stateFile(), JSON.stringify(state), { mode: 0o600 });
  chmodSync(stateFile(), 0o600);
}
export const randomPassword = () => secret(randomBytes(18).toString('base64url'));

// ---- processes ----------------------------------------------------------------------------------

export function run(command, args, { input, seconds = 60 } = {}) {
  const result = spawnSync(command, args, {
    input,
    encoding: 'utf8',
    timeout: seconds * 1000,
    maxBuffer: 64 << 20
  });
  if (result.error) throw new Error(`${command} ${args[0]}: ${result.error.message}`);
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}
const { AKUMA_E2E_KUBECONFIG: kubeconfig, AKUMA_E2E_CONTEXT: context } = process.env;
function target(flag) {
  // Without these kubectl would silently fall back to the user's own cluster.
  ok(kubeconfig && context, 'run this through tests/e2e/run.sh');
  return ['--kubeconfig', kubeconfig, flag, context];
}
/** kubectl against the test cluster; returns the result without judging it. */
export const tryKubectl = (args, options) => run('kubectl', [...target('--context'), ...args], options);
export function kubectl(args, options) {
  const result = tryKubectl(args, options);
  ok(result.code === 0, `kubectl ${args.slice(0, 3).join(' ')}: ${result.stderr.trim()}`);
  return result.stdout;
}
export const helm = (args, options) => run('helm', [...args, ...target('--kube-context')], options);
export const get = args => JSON.parse(kubectl(['get', ...args, '-o', 'json']));
/** True only when the API server says the object does not exist; other errors are raised. */
export function absent(args) {
  const result = tryKubectl(['get', ...args, '-o', 'name']);
  if (result.code === 0) return false;
  ok(/\(NotFound\)/.test(result.stderr), result.stderr.trim());
  return true;
}
export const apply = (...objects) => kubectl(['apply', '-f', '-'], {
  input: JSON.stringify({ apiVersion: 'v1', kind: 'List', items: objects })
});
/** Deletes objects this suite created. */
export const remove = args => kubectl(['delete', ...args, '--ignore-not-found', '--timeout=90s'], { seconds: 100 });

/** Refuses to touch a cluster that `install` did not set up. */
export function requireInstalled() {
  const state = readState();
  ok(state.clusterId, 'no installation is recorded: run `tests/e2e/run.sh install` on a fresh cluster first');
  equal(get(['namespace', 'kube-system']).metadata.uid, state.clusterId, 'cluster identity (wrong context?)');
  equal(get(['configmap', 'akuma-e2e', '-n', E2E_NAMESPACE]).data.runId, state.runId, 'installation marker');
  return state;
}

// ---- HTTPS entry point --------------------------------------------------------------------------

/** Terminates TLS on `listenPort` and forwards raw bytes, so HTTP and WebSocket behave the same. */
export async function tlsProxy(listenPort, upstreamPort) {
  const sockets = new Set();
  const server = createTlsServer({
    cert: readFileSync(join(stateDir, 'tls-cert.pem')),
    key: readFileSync(join(stateDir, 'tls-key.pem')),
    ALPNProtocols: ['http/1.1']
  }, client => {
    const upstream = connect(upstreamPort, '127.0.0.1');
    for (const [a, b] of [[client, upstream], [upstream, client]]) {
      sockets.add(a);
      a.on('error', () => b.destroy());
      a.on('close', () => {
        sockets.delete(a);
        b.destroy();
      });
      a.pipe(b);
    }
  });
  server.on('tlsClientError', () => {});
  await new Promise((resolve, reject) => server.once('error', reject).listen(listenPort, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    close() {
      server.close();
      sockets.forEach(s => s.destroy());
    }
  };
}
async function freePort() {
  const server = createTcpServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port: free } = server.address();
  await new Promise(resolve => server.close(resolve));
  return free;
}
/** Serves the Console at `origin`: TLS proxy -> kubectl port-forward -> Service. */
export async function openConsole() {
  const local = await freePort();
  let child, closed = false;
  const start = () => {
    child = spawn('kubectl', [...target('--context'), '-n', SYSTEM_NAMESPACE, 'port-forward', '--address', '127.0.0.1', 'service/platform-gateway', `${local}:8080`], { stdio: 'ignore' });
    child.on('error', () => {});
    // port-forward ends when its Pod goes away; bring it back until the scenario is over.
    child.on('exit', () => closed || setTimeout(() => closed || start(), 500));
  };
  start();
  process.on('exit', () => child.kill());
  const proxy = await tlsProxy(port, local);
  cleanup(() => {
    closed = true;
    child.kill();
    proxy.close();
  });
  await until('the gateway to be ready', async () => (await new Session().request('GET', '/readyz')).status === 200);
}

// ---- API client ---------------------------------------------------------------------------------

/** One browser-like session: cookie, CSRF token and Origin header. */
export class Session {
  constructor(base = origin) {
    this.base = base;
  }
  /** `headers` override the defaults; null removes one. */
  request(method, path, body, headers = {}) {
    const all = { origin: this.base };
    let payload;
    if (body !== undefined) {
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      all['content-type'] = 'application/json';
      all['content-length'] = Buffer.byteLength(payload);
    }
    if (this.cookie) all.cookie = this.cookie;
    if (this.csrf && method !== 'GET') all['x-csrf-token'] = this.csrf;
    Object.assign(all, headers);
    for (const name of Object.keys(all)) if (all[name] === null) delete all[name];
    return new Promise((resolve, reject) => {
      const req = httpsRequest(this.base + path, { method, headers: all, agent: false, timeout: 30000 }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c)).on('error', reject).on('end', () => {
          const text = Buffer.concat(chunks).toString();
          let json;
          try {
            json = JSON.parse(text);
          } catch { /* not JSON */ }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      });
      req.on('timeout', () => req.destroy(new Error(`${method} ${path}: no response in 30s`)));
      req.on('error', reject).end(payload);
    });
  }
  async login(username, password) {
    const res = await this.request('POST', '/auth/login', { username, password });
    if (res.status === 200) {
      this.setCookie = res.headers['set-cookie']?.[0] || '';
      this.cookie = this.setCookie.split(';')[0];
      this.csrf = secret(res.json.csrfToken);
      secret(this.cookie.split('=').slice(1).join('='));
    }
    return res;
  }
  /** Kubernetes API call through the gateway. */
  k8s(method, path, body, headers) {
    return this.request(method, LOCAL + path, body, headers);
  }
  /** Raw WebSocket handshake; resolves to the HTTP status, 101 when accepted. */
  handshake(path, { protocol, from = this.base } = {}) {
    const headers = {
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': randomBytes(16).toString('base64')
    };
    if (from) headers.origin = from;
    if (protocol) headers['sec-websocket-protocol'] = protocol;
    if (this.cookie) headers.cookie = this.cookie;
    return new Promise((resolve, reject) => {
      const req = httpsRequest(this.base + path, { headers, agent: false, timeout: 15000 });
      req.on('response', res => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('upgrade', (res, socket) => {
        socket.on('error', () => {}).destroy();
        resolve(res.statusCode);
      });
      req.on('timeout', () => req.destroy(new Error(`${path}: no handshake response in 15s`)));
      req.on('error', reject).end();
    });
  }
  /** Opens a WebSocket that records its messages and how it was closed. */
  async socket(path, protocols = []) {
    const ws = new WebSocket(this.base.replace(/^http/, 'ws') + path, {
      protocols,
      headers: { origin: this.base, cookie: this.cookie }
    });
    ws.binaryType = 'arraybuffer';
    const state = { ws, messages: [], closed: null };
    ws.onmessage = e => state.messages.push(typeof e.data === 'string' ? e.data : Buffer.from(e.data));
    ws.onclose = e => {
      state.closed = { code: e.code, reason: e.reason };
    };
    ws.onerror = () => {};
    const end = Date.now() + 15000;
    while (ws.readyState !== 1) {
      ok(!state.closed && Date.now() < end, `WebSocket ${path.split('?')[0]} did not open`);
      await sleep(50);
    }
    return state;
  }
}
/** Signs in with the recorded password. */
export async function signIn(username) {
  const session = new Session();
  const res = await session.login(username, readState().passwords[username]);
  equal(res.status, 200, `login as ${username}`);
  return session;
}
export async function changePassword(session, spec) {
  const res = await session.k8s('POST', '/apis/iam.api.akuma.io/v1alpha1/passwordchanges', {
    apiVersion: 'iam.api.akuma.io/v1alpha1', kind: 'PasswordChange', metadata: {}, spec
  });
  equal(res.status, 201, `password change for ${spec.username}`);
}
