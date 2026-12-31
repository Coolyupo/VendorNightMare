// AC1: one `helm install` on a fresh Kubernetes 1.37 or 1.38 cluster.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  E2E_NAMESPACE, SYSTEM_NAMESPACE, Session, absent, apply, changePassword, check, equal, get, helm, kubectl, log, ok,
  openConsole, origin, randomPassword, root, scenario, until, writeState
} from './lib.mjs';

const APISERVICES = ['tenancy', 'console', 'iam'].map(g => `v1alpha1.${g}.api.akuma.io`);
const DEPLOYMENTS = ['platform-controller', 'platform-apiserver', 'platform-gateway'];
// Namespaces that kubeadm, kind and NetworkPolicy-capable CNIs create themselves.
const BASE_NAMESPACES = /^(default|kube-(system|public|node-lease)|local-path-storage|calico-(system|apiserver)|tigera-operator|cilium(-secrets)?)$/;
// flannel alone does not enforce NetworkPolicy and is deliberately missing.
const POLICY_CNI = /^(kindnet|calico-node|canal|cilium|antrea-agent|kube-router|weave-net)$/;

function split(image) {
  const at = image.lastIndexOf(':');
  ok(at > image.lastIndexOf('/'), `image ${image} needs an explicit tag`);
  return [image.slice(0, at), image.slice(at + 1)];
}
/** Throws, before anything is written, when the cluster is unsuitable. */
function requireFreshCluster() {
  const { serverVersion } = JSON.parse(kubectl(['version', '-o', 'json']));
  ok(serverVersion.major === '1' && /^(37|38)\b/.test(serverVersion.minor), `Kubernetes 1.37 or 1.38 is required, the server is ${serverVersion.gitVersion}`);
  const foreign = get(['namespaces']).items.map(n => n.metadata.name).filter(n => !BASE_NAMESPACES.test(n));
  ok(!foreign.length, `the cluster is not fresh, it has namespaces: ${foreign.join(', ')}`);
  const crds = get(['customresourcedefinitions']).items.map(c => c.metadata.name).filter(n => n.endsWith('.akuma.io'));
  ok(!crds.length, `the cluster is not fresh, it has CRDs: ${crds.join(', ')}`);
  const cni = get(['daemonsets', '-A']).items.map(d => d.metadata.name).filter(n => POLICY_CNI.test(n));
  ok(cni.length, 'no CNI known to enforce NetworkPolicy was found');
  return `${serverVersion.gitVersion}, ${cni.join(', ')}`;
}

await scenario('install', async () => {
  log(`fresh cluster: ${requireFreshCluster()}`);

  const [kubectlRepository, kubectlTag] = split(process.env.AKUMA_E2E_KUBECTL_IMAGE);
  const values = {
    'controller.image.tag': 'e2e',
    'apiserver.image.tag': 'e2e',
    'gateway.image.tag': 'e2e',
    'preflight.image.repository': kubectlRepository,
    'preflight.image.tag': kubectlTag,
    'gateway.allowedOrigins[0]': origin
  };
  const installed = await check('a single helm install exits 0, including the preflight hook', () => {
    const result = helm([
      'install', 'platform-suite', join(root, 'deploy/helm/platform-suite'), '-n', SYSTEM_NAMESPACE, '--create-namespace',
      ...Object.entries(values).flatMap(([k, v]) => ['--set-string', `${k}=${v}`])
    ], { seconds: 420 });
    ok(result.code === 0, `exit ${result.code}: ${result.stderr.trim()}\n${result.stdout.trim()}`);
  });
  if (!installed) return;

  // From here on the other commands recognise the cluster as ours.
  const state = { clusterId: get(['namespace', 'kube-system']).metadata.uid, runId: randomUUID(), passwords: {} };
  apply(
    { apiVersion: 'v1', kind: 'Namespace', metadata: { name: E2E_NAMESPACE } },
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'akuma-e2e', namespace: E2E_NAMESPACE }, data: { runId: state.runId } }
  );
  writeState(state);

  await check('preflight objects are removed after success', () => {
    for (const [kind, ns] of [['job', SYSTEM_NAMESPACE], ['serviceaccount', SYSTEM_NAMESPACE], ['role', 'kube-system'], ['rolebinding', 'kube-system']]) {
      ok(absent([kind, 'platform-suite-preflight', '-n', ns]), `${ns} still has the ${kind}`);
    }
  });
  for (const name of DEPLOYMENTS) {
    await check(`Deployment ${name} is Available`, () => {
      kubectl(['-n', SYSTEM_NAMESPACE, 'wait', `deployment/${name}`, '--for=condition=Available', '--timeout=300s'], { seconds: 310 });
    });
  }
  for (const name of APISERVICES) {
    await check(`APIService ${name} is Available`, () => {
      kubectl(['wait', `apiservice/${name}`, '--for=condition=Available', '--timeout=120s'], { seconds: 130 });
    });
  }
  await check('discovery lists the aggregated resources', () => {
    for (const [group, resource] of [['tenancy', 'projects'], ['console', 'me'], ['iam', 'passwordchanges']]) {
      const { resources } = JSON.parse(kubectl(['get', '--raw', `/apis/${group}.api.akuma.io/v1alpha1`]));
      ok(resources.some(r => r.name === resource), `${group}.api.akuma.io does not serve ${resource}`);
    }
  });
  await check('the aggregated API answers projects', () => {
    equal(JSON.parse(kubectl(['get', '--raw', '/apis/tenancy.api.akuma.io/v1alpha1/projects'])).kind, 'ProjectList', 'kind');
  });

  await openConsole();
  await check('the gateway serves the built Console', async () => {
    const res = await new Session().request('GET', '/');
    equal(res.status, 200, 'status');
    ok(/<script[^>]+src=/.test(res.text), 'no script tag: was the gateway image built with BUILD_WEB=true?');
  });
  await check('the bootstrap administrator signs in and the initial password is replaced', async () => {
    const admin = await until('the initial login', async () => {
      const session = new Session();
      return (await session.login('admin', 'admin')).status === 200 && session;
    }, 90, 15000); // Slower than the limit of 5 failed logins a minute.
    const next = randomPassword();
    // Recorded first: losing it would lock the other commands out.
    writeState({ ...state, passwords: { admin: next } });
    await changePassword(admin, { username: 'admin', currentPassword: 'admin', newPassword: next });
    equal((await new Session().login('admin', 'admin')).status, 401, 'login with the old password');
    const again = new Session();
    equal((await again.login('admin', next)).status, 200, 'login with the new password');
    equal((await again.request('POST', '/auth/logout')).status, 204, 'logout');
  });
});
