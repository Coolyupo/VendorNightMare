// Test tenants, users, projects and Pods. Safe to run again: everything is applied or looked up first.
import { pathToFileURL } from 'node:url';
import {
  BUSYBOX, Session, absent, apply, changePassword, check, equal, get, kubectl, ok, openConsole, randomPassword, readState,
  requireInstalled, scenario, signIn, until, writeState
} from './lib.mjs';

const iam = 'iam.akuma.io/v1alpha1';
const tenancy = 'tenancy.api.akuma.io/v1alpha1';
/** user -> group. Each group is the only member of the tenant with the same prefix. */
const USERS = { alice: 'team-a-dev', carol: 'team-a-dev', bob: 'team-b-dev' };
export const TEAMS = ['team-a', 'team-b'];

/** A minimal Pod that satisfies the `restricted` Pod Security level. */
export function pod(namespace, name, command) {
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: { name, namespace, labels: { app: name, 'app.kubernetes.io/part-of': 'akuma-e2e' } },
    spec: {
      automountServiceAccountToken: false,
      terminationGracePeriodSeconds: 0,
      securityContext: { runAsNonRoot: true, runAsUser: 65532, seccompProfile: { type: 'RuntimeDefault' } },
      containers: [{
        name: 'main',
        image: BUSYBOX,
        imagePullPolicy: 'IfNotPresent',
        command,
        resources: { requests: { cpu: '10m', memory: '16Mi' }, limits: { cpu: '100m', memory: '32Mi' } },
        securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } }
      }]
    }
  };
}

/** Needs an open Console. Returns an administrator session. */
export async function ensureFixtures() {
  requireInstalled();
  apply(
    ...TEAMS.map(name => ({
      apiVersion: 'tenancy.akuma.io/v1alpha1',
      kind: 'Tenant',
      metadata: { name },
      spec: {
        displayName: name,
        podSecurityLevel: 'baseline',
        networkIsolation: true,
        admins: [{ kind: 'User', name: 'admin' }],
        members: [{ kind: 'Group', name: `${name}-dev` }],
        viewers: []
      }
    })),
    ...TEAMS.map(name => ({
      apiVersion: iam,
      kind: 'Group',
      metadata: { name: `${name}-dev` },
      spec: { displayName: `${name}-dev`, members: Object.keys(USERS).filter(u => USERS[u] === `${name}-dev`) }
    })),
    ...Object.keys(USERS).map(name => ({
      apiVersion: iam,
      kind: 'User',
      metadata: { name },
      spec: { displayName: name, disabled: false, credentialSecretRef: { namespace: 'akuma-credentials', name: `user-${name}` } }
    }))
  );

  const admin = await signIn('admin');
  for (const username of Object.keys(USERS)) {
    const state = readState();
    if (state.passwords[username]) continue;
    const newPassword = randomPassword();
    await changePassword(admin, { username, newPassword });
    writeState({ ...state, passwords: { ...state.passwords, [username]: newPassword } });
  }
  for (const name of TEAMS) {
    if (!absent(['namespace', name])) continue;
    const res = await admin.k8s('POST', `/apis/${tenancy}/projects`, {
      apiVersion: tenancy, kind: 'Project', metadata: { name }, spec: { tenant: name, displayName: name }
    });
    equal(res.status, 201, `create project ${name}`);
  }
  for (const name of TEAMS) {
    await until(`the controller to set up ${name}`, () => {
      for (const object of [
        'serviceaccount/akuma-catalog-deployer', 'rolebinding/akuma-catalog-deployer', 'rolebinding/akuma-tenant-members',
        'networkpolicy/akuma-tenant-isolation'
      ]) kubectl(['get', object, '-n', name]);
      return get(['namespace', name]).metadata.labels['pod-security.kubernetes.io/enforce'] === 'baseline';
    }, 90);
  }
  for (const username of Object.keys(USERS)) {
    // The gateway learns about users and groups through a watch. The slow interval stays below its
    // limit of 5 failed logins a minute.
    await until(`${username} to be usable`, async () => {
      const session = await signIn(username);
      const { user } = (await session.request('GET', '/auth/session')).json;
      await session.request('POST', '/auth/logout');
      return user.groups.includes(`akuma:${USERS[username]}`);
    }, 90, 15000);
  }
  return admin;
}

/** A web server and a client Pod in each team namespace. Returns the server Pod IPs. */
export function ensurePods() {
  const ips = {};
  for (const ns of TEAMS) {
    apply(
      pod(ns, 'e2e-server', ['sh', '-c', `mkdir -p /tmp/www && echo hello-from-${ns} > /tmp/www/index.html && exec httpd -f -p 8080 -h /tmp/www`]),
      pod(ns, 'e2e-client', ['sleep', '1000000'])
    );
  }
  for (const ns of TEAMS) {
    kubectl(['-n', ns, 'wait', 'pod/e2e-server', 'pod/e2e-client', '--for=condition=Ready', '--timeout=120s'], { seconds: 130 });
    ips[ns] = get(['pod', 'e2e-server', '-n', ns]).status.podIP;
    ok(ips[ns], `${ns}/e2e-server has no Pod IP`);
  }
  return ips;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await scenario('fixtures', async () => {
    requireInstalled();
    await openConsole();
    await check('test tenants, users and projects are ready', async () => void await ensureFixtures());
  });
}
