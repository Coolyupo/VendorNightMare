// AC3: project visibility, namespace admission policy, Pod Security and NetworkPolicy.
import {
  SYSTEM_NAMESPACE, absent, apply, check, cleanup, equal, get, kubectl, ok, openConsole, remove, requireInstalled, scenario,
  signIn, sleep, tryKubectl, until
} from './lib.mjs';
import { TEAMS, ensureFixtures, ensurePods, pod } from './fixtures.mjs';

const PROJECTS = '/apis/tenancy.api.akuma.io/v1alpha1/projects';
const project = (name, tenant) => ({ apiVersion: 'tenancy.api.akuma.io/v1alpha1', kind: 'Project', metadata: { name }, spec: { tenant } });
const POLICY_MESSAGE = 'Only platform administrators may modify';
const TENANT = 'tenancy.akuma.io/tenant';
const ENFORCE = 'pod-security.kubernetes.io/enforce';
const OPERATOR = 'e2e-namespace-operator';
const RBAC = 'rbac.authorization.k8s.io';

async function visibility(admin, alice) {
  const names = async session => (await session.k8s('GET', PROJECTS)).json.items.map(p => p.metadata.name);
  await check('admin sees both projects', async () => {
    const seen = await names(admin);
    for (const team of TEAMS) ok(seen.includes(team), `${team} is missing`);
  });
  await check('alice sees only team-a', async () => equal(await names(alice), ['team-a'], 'projects'));
  await check('discovery through the gateway serves the platform groups to alice', async () => {
    const res = await alice.k8s('GET', '/apis');
    equal(res.status, 200, 'status');
    for (const group of ['tenancy.api.akuma.io', 'console.api.akuma.io', 'iam.api.akuma.io', 'catalog.akuma.io']) {
      ok(res.json.groups.some(g => g.name === group), `${group} is missing`);
    }
  });
  for (const [path, status] of [
    ['/api/v1/namespaces/team-a/pods', 200],
    ['/api/v1/namespaces/team-b/pods', 403],
    ['/api/v1/namespaces/team-b/secrets', 403],
    [`${PROJECTS}/team-b`, 404],
    [`/api/v1/namespaces/${SYSTEM_NAMESPACE}/secrets/akuma-ca`, 403],
    ['/api/v1/namespaces/akuma-credentials/secrets/user-admin', 403],
    ['/api/v1/nodes', 403],
    ['/apis/iam.akuma.io/v1alpha1/users', 403]
  ]) {
    await check(`alice GET ${path} is ${status}`, async () => equal((await alice.k8s('GET', path)).status, status, 'status'));
  }
  await check('alice cannot create a project', async () => {
    equal((await alice.k8s('POST', PROJECTS, project('e2e-denied', 'team-a'))).status, 403, 'status');
    ok(absent(['namespace', 'e2e-denied']), 'the namespace was created');
  });
}

async function admissionPolicy(admin) {
  // The operator may write namespaces but is no platform administrator. RBAC allows every request
  // below, so a denial with the policy's message can only come from the policy.
  cleanup(() => remove(['clusterrolebinding,clusterrole', OPERATOR]));
  cleanup(() => remove(['namespace', 'e2e-vap', 'e2e-vap-plain', 'e2e-vap-admins', 'e2e-project']));
  apply(
    {
      apiVersion: `${RBAC}/v1`,
      kind: 'ClusterRole',
      metadata: { name: OPERATOR },
      rules: [{ apiGroups: [''], resources: ['namespaces', 'namespaces/status', 'namespaces/finalize'], verbs: ['get', 'create', 'update', 'patch'] }]
    },
    {
      apiVersion: `${RBAC}/v1`,
      kind: 'ClusterRoleBinding',
      metadata: { name: OPERATOR },
      subjects: [{ kind: 'User', name: OPERATOR, apiGroup: RBAC }],
      roleRef: { kind: 'ClusterRole', name: OPERATOR, apiGroup: RBAC }
    }
  );
  const operator = ['--as', OPERATOR, '--as-group', 'system:authenticated'];
  const admins = ['--as', 'e2e-platform-admin', '--as-group', 'akuma:admins', '--as-group', 'system:authenticated'];
  const create = (identity, name, labels) => tryKubectl([...identity, 'create', '-f', '-'], {
    input: JSON.stringify({ apiVersion: 'v1', kind: 'Namespace', metadata: { name, labels } })
  });
  // A server-side dry run still passes through admission and leaves the fixtures unchanged.
  const patch = (identity, metadata, ...extra) => tryKubectl([
    ...identity, 'patch', 'namespace', 'team-a', '--type=merge', '--dry-run=server', '-p', JSON.stringify({ metadata }), ...extra
  ]);
  const allowed = result => ok(result.code === 0, result.stderr.trim());
  const denied = result => {
    ok(result.code !== 0, 'the request was allowed');
    ok(result.stderr.includes(POLICY_MESSAGE), `denied for another reason: ${result.stderr.trim()}`);
  };
  await until("the operator's role to take effect", () => tryKubectl([...operator, 'get', 'namespace', 'team-a']).code === 0, 30);

  for (const [what, metadata] of [
    ['removing the tenant label', { labels: { [TENANT]: null } }],
    ['moving to another tenant', { labels: { [TENANT]: 'team-b' } }],
    ['removing the Pod Security label', { labels: { [ENFORCE]: null } }],
    ['weakening Pod Security', { labels: { [ENFORCE]: 'privileged' } }],
    ['adding a Pod Security label', { labels: { 'pod-security.kubernetes.io/audit': 'privileged' } }],
    ['changing the managed-by-tenant annotation', { annotations: { 'tenancy.akuma.io/managed-by-tenant': 'team-b' } }]
  ]) {
    await check(`policy, UPDATE, ${what}: non-administrator denied`, () => denied(patch(operator, metadata)));
    await check(`policy, UPDATE, ${what}: group akuma:admins allowed`, () => allowed(patch(admins, metadata)));
  }
  await check('policy, UPDATE of /status, moving to another tenant: non-administrator denied', () => {
    denied(patch(operator, { labels: { [TENANT]: 'team-b' } }, '--subresource=status'));
  });
  await check('policy, UPDATE of /finalize, moving to another tenant: non-administrator denied', () => {
    const live = get(['namespace', 'team-a']);
    live.metadata.labels[TENANT] = 'team-b';
    denied(tryKubectl([...operator, 'replace', '--raw', '/api/v1/namespaces/team-a/finalize?dryRun=All', '-f', '-'], { input: JSON.stringify(live) }));
  });
  await check('policy, UPDATE, other labels: non-administrator allowed, also through /status', () => {
    allowed(patch(operator, { labels: { 'example.com/e2e': 'yes' } }));
    allowed(patch(operator, { labels: { 'example.com/e2e': 'yes' } }, '--subresource=status'));
  });
  await check('policy, UPDATE, weakening Pod Security: cluster administrator allowed', () => {
    allowed(patch([], { labels: { [ENFORCE]: 'privileged' } }));
  });
  await check('policy, CREATE with a tenant label: non-administrator denied', () => {
    denied(create(operator, 'e2e-vap', { [TENANT]: 'team-a' }));
    ok(absent(['namespace', 'e2e-vap']), 'the namespace was created');
  });
  await check('policy, CREATE without a tenant label: non-administrator allowed', () => {
    allowed(create(operator, 'e2e-vap-plain', { 'example.com/e2e': 'yes' }));
  });
  await check('policy, adopting that namespace into a tenant: non-administrator denied', () => {
    denied(tryKubectl([...operator, 'patch', 'namespace', 'e2e-vap-plain', '--type=merge', '-p', JSON.stringify({ metadata: { labels: { [TENANT]: 'team-a' } } })]));
  });
  await check('policy, CREATE with a tenant label: group akuma:admins allowed', () => {
    allowed(create(admins, 'e2e-vap-admins', { [TENANT]: 'team-a' }));
  });
  await check('policy, CREATE through the aggregated projects API: allowed', async () => {
    equal((await admin.k8s('POST', PROJECTS, project('e2e-project', 'team-a'))).status, 201, 'status');
    equal(get(['namespace', 'e2e-project']).metadata.labels[TENANT], 'team-a', 'tenant label');
  });
}

async function podSecurity(alice) {
  const create = (name, change = () => {}) => {
    const body = pod('team-a', name, ['true']);
    change(body.spec);
    return alice.k8s('POST', '/api/v1/namespaces/team-a/pods?dryRun=All', body);
  };
  await check('alice may create an ordinary Pod', async () => equal((await create('e2e-psa')).status, 201, 'status'));
  for (const [what, change] of [
    ['a privileged Pod', spec => { spec.containers[0].securityContext = { privileged: true }; }],
    ['a Pod with hostPath /', spec => { spec.volumes = [{ name: 'host', hostPath: { path: '/' } }]; }],
    ['a Pod with hostNetwork', spec => { spec.hostNetwork = true; }]
  ]) {
    await check(`Pod Security refuses ${what} from alice`, async () => {
      const res = await create('e2e-psa', change);
      equal(res.status, 403, 'status');
      ok(/violates PodSecurity/.test(res.json?.message), `refused for another reason: ${res.json?.message}`);
    });
  }
}

/** Connects by Pod IP and port, so that no Service or DNS problem can look like isolation. */
async function networkPolicy() {
  const ips = ensurePods();
  const probe = (from, to) => {
    const host = ips[to].includes(':') ? `[${ips[to]}]` : ips[to];
    // The shell always prints a verdict, so a failing `kubectl exec` cannot pass for isolation.
    const script = `if body=$(wget -T 3 -q -O - http://${host}:8080/ 2>&1); then echo "REACHED $body"; else echo "BLOCKED $body"; fi`;
    const out = kubectl(['-n', from, 'exec', 'e2e-client', '--', 'sh', '-c', script], { seconds: 30 }).trim();
    ok(/^(REACHED|BLOCKED)/.test(out), `unexpected probe output: ${out}`);
    return out;
  };
  const route = (from, to) => `${from}/e2e-client -> ${ips[to]}:8080`;
  const reaches = (team, note = '') => check(`${team} client reaches the ${team} server${note}`, () => until('the connection', () => {
    const out = probe(team, team);
    ok(out === `REACHED hello-from-${team}`, out);
    return route(team, team);
  }, 30));
  const blocked = (from, to) => check(`${from} client cannot reach the ${to} server in 5 attempts`, async () => {
    for (let i = 0; i < 5; i++) {
      const out = probe(from, to);
      ok(out.startsWith('BLOCKED'), out);
      await sleep(1000);
    }
    return route(from, to);
  });
  await reaches('team-a');
  await reaches('team-b');
  await blocked('team-b', 'team-a');
  await blocked('team-a', 'team-b');
  await reaches('team-a', ' afterwards: the block was no outage');
}

await scenario('tenants', async () => {
  requireInstalled();
  await openConsole();
  const admin = await ensureFixtures();
  const alice = await signIn('alice');
  await visibility(admin, alice);
  await admissionPolicy(admin);
  await podSecurity(alice);
  await networkPolicy();
});
