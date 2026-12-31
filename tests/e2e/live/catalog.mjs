// AC3: catalog lifecycle through the Console, and refusal of charts that leave their namespace.
import {
  E2E_NAMESPACE, absent, apply, check, cleanup, equal, get, kubectl, ok, openConsole, remove, requireInstalled, scenario,
  signIn, until
} from './lib.mjs';
import { buildRepository } from './charts.mjs';
import { consoleFor, openBrowser } from './console.mjs';
import { ensureFixtures, pod } from './fixtures.mjs';

const API = 'catalog.akuma.io/v1alpha1';
const SOURCES = 'catalogsources.catalog.akuma.io';
const RELEASES = 'catalogreleases.catalog.akuma.io';
const SOURCE = 'akuma-e2e';
const RELEASE = 'e2e-demo';
const REFUSED = { 'cluster-scoped': 'e2e-cluster-scoped', 'cross-namespace': 'e2e-cross-namespace' };

/** Serves the packaged charts from a ConfigMap at http://chart-repo.akuma-e2e.svc:8080. */
function publishCharts() {
  const binaryData = Object.fromEntries(Object.entries(buildRepository()).map(([file, data]) => [file, data.toString('base64')]));
  const server = pod(E2E_NAMESPACE, 'chart-repo', ['httpd', '-f', '-p', '8080', '-h', '/charts']);
  server.spec.containers[0].volumeMounts = [{ name: 'charts', mountPath: '/charts', readOnly: true }];
  server.spec.volumes = [{ name: 'charts', configMap: { name: 'chart-repo' } }];
  // Recreated, so that a repeated run never serves the charts of an earlier one.
  remove(['pod', 'chart-repo', '-n', E2E_NAMESPACE]);
  apply(
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'chart-repo', namespace: E2E_NAMESPACE }, binaryData },
    server,
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'chart-repo', namespace: E2E_NAMESPACE },
      spec: { selector: { app: 'chart-repo' }, ports: [{ port: 8080 }] }
    }
  );
  kubectl(['-n', E2E_NAMESPACE, 'wait', 'pod/chart-repo', '--for=condition=Ready', '--timeout=120s'], { seconds: 130 });
}

const condition = object => object.status?.conditions?.find(c => c.type === 'Ready');
/** Waits until the controller has acted on the current generation. */
const settled = (name, phase) => until(`release ${name} to be ${phase}`, () => {
  const object = get([RELEASES, name, '-n', 'team-a']);
  const ready = condition(object);
  ok(ready?.observedGeneration === object.metadata.generation, 'the current generation has not been reconciled');
  ok(object.status.phase === phase, `${object.status.phase}: ${ready.reason}: ${ready.message}`);
  return object;
}, 90);
const missing = (kind, name, ns) => ok(absent([kind, name, '-n', ns]), `${kind} ${ns}/${name} exists`);

async function sync() {
  publishCharts();
  apply({
    apiVersion: API,
    kind: 'CatalogSource',
    metadata: { name: SOURCE },
    spec: { displayName: 'E2E charts', sourceType: 'helm-repo', url: `http://chart-repo.${E2E_NAMESPACE}.svc:8080`, syncIntervalSeconds: 30 }
  });
  const source = await until('the source to be Ready', () => {
    const object = get([SOURCES, SOURCE]);
    ok(condition(object)?.status === 'True', condition(object)?.message || 'no Ready condition');
    return object;
  }, 120);
  const templates = get(['catalogtemplates.catalog.akuma.io']).items.filter(t => t.spec.sourceName === SOURCE);
  equal(templates.map(t => `${t.spec.chart} ${t.spec.version}`).sort(), [
    'cluster-scoped 1.0.0', 'cross-namespace 1.0.0', 'demo 1.0.0', 'demo 2.0.0'
  ], 'templates');
  equal(source.status.templateCount, 4, 'templateCount');
  for (const t of templates) {
    ok(/^(sha256:)?[0-9a-f]{64}$/.test(t.spec.digest), `${t.metadata.name} has no digest`);
    ok(t.spec.chart !== 'demo' || t.spec.valuesSchema?.properties?.color, `${t.metadata.name} has no values schema`);
  }
  return templates;
}

/** Installs, upgrades and deletes a release as alice in the Console. */
async function lifecycle() {
  const { page, link, button, project } = await consoleFor(await openBrowser(), 'alice');
  const row = page.getByRole('region', { name: 'Releases' }).getByRole('row').filter({ hasText: RELEASE });
  const dialog = page.getByRole('dialog');
  const submit = async name => {
    await dialog.getByRole('button', { name, exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  const deployed = object => object.status.deployedResources.map(r => `${r.kind} ${r.namespace}/${r.name}`).sort();
  const main = () => get(['configmap', `${RELEASE}-main`, '-n', 'team-a']).data;
  await link('Catalog').click();
  await project.selectOption('team-a');

  if (!await check('alice installs demo 1.0.0 through the schema form', async () => {
    await button('Install demo').click();
    await dialog.getByLabel('Release name').fill(RELEASE);
    await dialog.getByLabel('Version').selectOption({ label: '1.0.0' });
    await dialog.getByLabel('color').selectOption({ label: 'blue' });
    await submit('Install');
    equal(deployed(await settled(RELEASE, 'Ready')), [`ConfigMap team-a/${RELEASE}-extra`, `ConfigMap team-a/${RELEASE}-main`], 'deployedResources');
    equal(main(), { color: 'blue', version: '1.0.0' }, 'data');
    await row.getByText('Ready', { exact: true }).waitFor();
  })) return;
  await check('alice upgrades to 2.0.0: values are kept, the dropped object is pruned', async () => {
    await row.getByRole('button', { name: 'Upgrade', exact: true }).click();
    await dialog.getByLabel('Version').selectOption({ label: '2.0.0' });
    await submit('Upgrade');
    equal(deployed(await settled(RELEASE, 'Ready')), [`ConfigMap team-a/${RELEASE}-main`], 'deployedResources');
    equal(main(), { color: 'blue', version: '2.0.0' }, 'data');
    missing('configmap', `${RELEASE}-extra`, 'team-a');
  });
  await check('alice deletes the release: its finalizer removes the objects', async () => {
    await row.getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.getByLabel('Resource name').fill(RELEASE);
    await submit('Delete');
    await until('the release to be gone', () => absent([RELEASES, RELEASE, '-n', 'team-a']), 90);
    missing('configmap', `${RELEASE}-main`, 'team-a');
    await row.waitFor({ state: 'detached' });
  });
}

async function refusals(templates) {
  const alice = await signIn('alice');
  for (const [chart, name] of Object.entries(REFUSED)) {
    await check(`the ${chart} chart is refused as Forbidden and creates nothing`, async () => {
      const templateRef = { name: templates.find(t => t.spec.chart === chart).metadata.name };
      const res = await alice.k8s('POST', `/apis/${API}/namespaces/team-a/catalogreleases`, {
        apiVersion: API, kind: 'CatalogRelease', metadata: { name, namespace: 'team-a' }, spec: { templateRef, values: {}, paused: false }
      });
      equal(res.status, 201, 'create');
      const { status, reason } = condition(await settled(name, 'Failed'));
      equal([status, reason], ['False', 'Forbidden'], 'Ready condition');
      // Each chart also has a legitimate ConfigMap: refusal is all or nothing.
      missing('configmap', `${name}-allowed`, 'team-a');
      if (chart === 'cluster-scoped') ok(absent(['clusterrole', `${name}-escape`]), 'the ClusterRole exists');
      else missing('configmap', `${name}-escape`, 'team-b');
      remove([RELEASES, name, '-n', 'team-a']);
    });
  }
}

await scenario('catalog', async () => {
  requireInstalled();
  await openConsole();
  await ensureFixtures();
  cleanup(() => remove(['pod/chart-repo', 'service/chart-repo', 'configmap/chart-repo', '-n', E2E_NAMESPACE]));
  cleanup(() => remove([SOURCES, SOURCE]));
  // Runs first: releases are cleaned up by the deployer of a namespace that still exists.
  cleanup(() => remove([RELEASES, RELEASE, ...Object.values(REFUSED), '-n', 'team-a']));
  let templates;
  if (!await check('the source publishes every chart version with its digest and schema', async () => {
    templates = await sync();
  })) return;
  await lifecycle();
  await refusals(templates);
});
