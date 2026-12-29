// AC3: authentication, proxy rules and WebSocket revocation of the gateway.
import {
  LOCAL, Session, check, cleanup, equal, kubectl, ok, openConsole, readState, remove, requireInstalled, scenario, signIn, until
} from './lib.mjs';
import { ensureFixtures, ensurePods } from './fixtures.mjs';

const CONFIGMAPS = '/api/v1/namespaces/team-a/configmaps';
const EXEC = `${LOCAL}/api/v1/namespaces/team-a/pods/e2e-client/exec?command=cat&container=main&stdin=true&stdout=true&stderr=true`;
const PROTOCOL = 'v5.channel.k8s.io';
const FOREIGN = 'https://evil.example';

async function authentication() {
  const { alice: password } = readState().passwords;
  await check('without a session: /auth/session and the proxy are 401', async () => {
    const nobody = new Session();
    equal((await nobody.request('GET', '/auth/session')).status, 401, '/auth/session');
    equal((await nobody.k8s('GET', '/api/v1/namespaces')).status, 401, 'proxy');
  });
  await check('a wrong password and an unknown user get the same 401', async () => {
    const wrong = await new Session().login('bob', 'not-the-password');
    const unknown = await new Session().login('e2e-nobody', 'not-the-password');
    equal([wrong.status, unknown.status], [401, 401], 'statuses');
    equal(unknown.text, wrong.text, 'body');
  });
  await check('login from a foreign Origin is 403', async () => {
    const res = await new Session().request('POST', '/auth/login', { username: 'alice', password }, { origin: FOREIGN });
    equal(res.status, 403, 'status');
    ok(!res.headers['set-cookie'], 'a cookie was set');
  });
  await check('login with a form content type is 415', async () => {
    const res = await new Session().request('POST', '/auth/login', 'username=alice', { 'content-type': 'application/x-www-form-urlencoded' });
    equal(res.status, 415, 'status');
  });
  const alice = await signIn('alice');
  await check('the session cookie is HttpOnly, Secure and SameSite', () => {
    for (const attribute of [/;\s*HttpOnly/i, /;\s*Secure/i, /;\s*SameSite=(Lax|Strict)/i]) ok(attribute.test(alice.setCookie), `missing ${attribute}`);
  });
  await check('the session belongs to alice', async () => equal((await alice.request('GET', '/auth/session')).json.user.username, 'alice', 'username'));
  return alice;
}

async function proxyRules(alice) {
  const body = { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'e2e-csrf', namespace: 'team-a' } };
  await check('a write needs the CSRF token: missing 403, wrong 403, right 201', async () => {
    remove(['configmap', 'e2e-csrf', '-n', 'team-a']);
    equal([
      (await alice.k8s('POST', CONFIGMAPS, body, { 'x-csrf-token': null })).status,
      (await alice.k8s('POST', CONFIGMAPS, body, { 'x-csrf-token': 'wrong' })).status,
      (await alice.k8s('POST', CONFIGMAPS, body)).status
    ], [403, 403, 201], 'statuses');
  });
  // Even for an administrator, whom RBAC would allow.
  const admin = await signIn('admin');
  for (const path of [
    '/api/v1/namespaces/team-a/pods/e2e-server:8080/proxy/',
    '/api/v1/namespaces/platform-system/services/platform-gateway:8080/proxy/healthz',
    '/api/v1/nodes/any/proxy/pods'
  ]) {
    await check(`admin GET ${path} is 403`, async () => equal((await admin.k8s('GET', path)).status, 403, 'status'));
  }
  await check('proxied responses carry nosniff and a CSP sandbox', async () => {
    const { headers } = await alice.k8s('GET', CONFIGMAPS);
    equal(headers['x-content-type-options'], 'nosniff', 'X-Content-Type-Options');
    ok(/sandbox/.test(headers['content-security-policy']), 'Content-Security-Policy has no sandbox');
  });
  await check('impersonation headers sent by a client have no effect', async () => {
    const headers = { 'impersonate-user': 'admin', 'impersonate-group': 'system:masters' };
    equal((await alice.k8s('GET', '/api/v1/nodes', undefined, headers)).status, 403, 'status');
  });
}

async function handshakes(alice) {
  for (const [name, path, protocol] of [['watch', '/ws/watch'], ['exec', EXEC, PROTOCOL]]) {
    await check(`${name} WebSocket: allowed 101, foreign Origin 403, no Origin 403, no session 401`, async () => {
      equal([
        await alice.handshake(path, { protocol }),
        await alice.handshake(path, { protocol, from: FOREIGN }),
        await alice.handshake(path, { protocol, from: null }),
        await new Session().handshake(path, { protocol })
      ], [101, 403, 403, 401], 'statuses');
    });
  }
  await check('alice cannot exec into team-b', async () => {
    equal(await alice.handshake(EXEC.replace('team-a', 'team-b'), { protocol: PROTOCOL }), 403, 'status');
  });
}

// ---- streams ------------------------------------------------------------------------------------

async function openWatch(session) {
  const list = await session.k8s('GET', CONFIGMAPS);
  equal(list.status, 200, 'list');
  const socket = await session.socket('/ws/watch');
  socket.ws.send(JSON.stringify({ action: 'subscribe', id: 'e2e', path: CONFIGMAPS, resourceVersion: list.json.metadata.resourceVersion }));
  return socket;
}
const event = (socket, name) => until(`the ADDED event for ${name}`, () => socket.messages.map(m => JSON.parse(m)).some(
  m => m.id === 'e2e' && m.event.type === 'ADDED' && m.event.object.metadata.name === name
), 15, 100);
function touch(name) {
  remove(['configmap', name, '-n', 'team-a']);
  kubectl(['create', 'configmap', name, '-n', 'team-a']);
}
/** The first byte of an exec message is its channel: 0 is stdin, 1 is stdout. */
async function echo(socket, text) {
  socket.ws.send(Buffer.from(`\0${text}\n`));
  await until(`the echo of "${text}"`, () => Buffer.concat(
    socket.messages.filter(m => m[0] === 1).map(m => m.subarray(1))
  ).toString().includes(text), 15, 100);
}
async function openExec(session) {
  const socket = await session.socket(EXEC, [PROTOCOL]);
  equal(socket.ws.protocol, PROTOCOL, 'subprotocol');
  await echo(socket, 'hello');
  return socket;
}
const openBoth = async session => ({ watch: await openWatch(session), exec: await openExec(session) });
async function revoked(session, sockets) {
  for (const [name, socket] of Object.entries(sockets)) {
    await until(`the ${name} WebSocket to close`, () => socket.closed, 15, 100);
    equal(socket.closed.code, 1008, `${name} close code`);
  }
  equal((await session.request('GET', '/auth/session')).status, 401, 'session after revocation');
  equal((await session.k8s('GET', CONFIGMAPS)).status, 401, 'API after revocation');
}

async function revocation(alice) {
  cleanup(() => remove(['configmap', 'e2e-csrf', 'e2e-event', 'e2e-logout', 'e2e-disabled', '-n', 'team-a']));
  let control, carol, sockets;
  if (!await check('watch delivers events and exec echoes, for alice and carol', async () => {
    control = await openBoth(alice);
    carol = await signIn('carol');
    sockets = await openBoth(carol);
    touch('e2e-event');
    await event(control.watch, 'e2e-event');
    await event(sockets.watch, 'e2e-event');
  })) return;
  const survives = name => check(`alice's streams still work (${name})`, async () => {
    touch(name);
    await event(control.watch, name);
    await echo(control.exec, name);
  });

  await check('logout closes both WebSockets with 1008 and ends the session', async () => {
    equal((await carol.request('POST', '/auth/logout', undefined, { 'x-csrf-token': null })).status, 403, 'logout without a CSRF token');
    ok(!sockets.watch.closed && !sockets.exec.closed, 'the refused logout closed a WebSocket');
    equal((await carol.request('POST', '/auth/logout')).status, 204, 'logout');
    await revoked(carol, sockets);
  });
  await survives('e2e-logout');

  const setDisabled = disabled => kubectl(['patch', 'users.iam.akuma.io', 'carol', '--type=merge', '-p', JSON.stringify({ spec: { disabled } })]);
  await check('disabling the user closes both WebSockets, ends the session and refuses login', async () => {
    carol = await signIn('carol');
    sockets = await openBoth(carol);
    cleanup(() => setDisabled(false));
    setDisabled(true);
    await revoked(carol, sockets);
    equal((await new Session().login('carol', readState().passwords.carol)).status, 401, 'login while disabled');
  });
  await survives('e2e-disabled');
}

await scenario('gateway', async () => {
  requireInstalled();
  await openConsole();
  await ensureFixtures();
  ensurePods();
  const alice = await authentication();
  await proxyRules(alice);
  await handshakes(alice);
  await revocation(alice);
});
