// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider, useRouterState } from '@tanstack/react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { base, identify } from '../../api/client';
import { MetricsProviderContext, type MetricsProvider } from '../../api/metrics';
import { Workloads } from './Workloads';

vi.mock('../Editor', () => ({
  default: ({ initial, change }: { initial: string; change: (value: string) => void }) =>
    <textarea aria-label="Resource YAML" defaultValue={initial} onChange={e => change(e.target.value)} />
}));
vi.mock('../../api/watch', () => ({ subscribe: () => () => {} }));
afterEach(() => { cleanup(); identify(null); vi.unstubAllGlobals(); });

const namespace = 'team-a';
const metadata = (name: string, ns = namespace) => ({ name, namespace: ns, uid: ns + ':' + name });
const deployment = (ns: string) => ({ metadata: metadata('web', ns), spec: { replicas: 3 }, status: { readyReplicas: 2 } });
const pod = {
  metadata: metadata('broken'), spec: { containers: [{ name: 'app' }] },
  status: { phase: 'Running', containerStatuses: [{ name: 'app', state: { waiting: { reason: 'CrashLoopBackOff' } } }] }
};
const hpa = {
  metadata: metadata('web-hpa'),
  spec: { scaleTargetRef: { apiVersion: 'apps/v1', kind: 'Deployment', name: 'web' }, minReplicas: 2, maxReplicas: 5,
    metrics: [{ type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 80 } } }] },
  status: { currentReplicas: 3, currentMetrics: [{ type: 'Resource', resource: { name: 'cpu', current: { averageUtilization: 60 } } }] }
};

function setup({ allowed = true, failed = false, revoke = false, metricsStatus, provider, path = '/workloads', respond }: {
  respond?: (path: string, init?: RequestInit) => Response | Promise<Response> | undefined;
  allowed?: boolean; failed?: boolean; revoke?: boolean; metricsStatus?: number; provider?: MetricsProvider; path?: string;
} = {}) {
  identify({ user: { username: 'operator', groups: ['developers'] }, csrfToken: 'fixture' });
  let grant = allowed;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const currentPath = url.slice(base.length);
    const custom = await respond?.(currentPath, init);
    if (custom) return custom;
    if (currentPath.endsWith('/selfsubjectaccessreviews')) {
      const { verb, resource } = JSON.parse(String(init?.body)).spec.resourceAttributes;
      if (verb === 'list' && resource === 'pods') {
        if (failed) return Response.json({ message: 'failed access review' }, { status: 503 });
        return Response.json({ status: { allowed: grant } });
      }
      return Response.json({ status: { allowed: true } });
    }
    if (currentPath.endsWith('/selfsubjectrulesreviews')) return Response.json({ status: { resourceRules: [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }] } });
    if (init?.method === 'PATCH') return Response.json({});
    if (currentPath.includes('metrics.k8s.io')) return metricsStatus ? Response.json({}, { status: metricsStatus }) : Response.json({ items: [] });
    if (currentPath === '/api/v1/namespaces') return Response.json({ items: ['team-a', 'team-b'].map(name => ({ metadata: { name } })) });
    const ns = /\/namespaces\/([^/]+)\//.exec(currentPath)?.[1];
    if (revoke && !ns && currentPath.endsWith('/deployments')) {
      grant = false;
      return Response.json({ message: 'Access denied' }, { status: 403 });
    }
    const items = currentPath.endsWith('/deployments') ? [deployment('team-a'), deployment('team-b')]
      : currentPath.endsWith('/horizontalpodautoscalers') ? [hpa]
        : currentPath.endsWith('/pods') ? [pod]
          : currentPath.endsWith('/events') ? [
            { metadata: metadata('event-a'), involvedObject: { ...pod.metadata, kind: 'Pod' }, message: 'Pod event A' },
            { metadata: metadata('event-b'), involvedObject: { kind: 'Pod', name: 'different', namespace }, message: 'Unrelated event B' }
          ] : [];
    return Response.json({ items: ns ? items.filter(item => item.metadata.namespace === ns) : items });
  });
  vi.stubGlobal('fetch', fetch);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Page() {
    const pathname = useRouterState({ select: state => state.location.pathname });
    const body = <Workloads namespace={namespace} projects={['team-a', 'team-b']} pathname={pathname} />;
    return provider ? <MetricsProviderContext.Provider value={provider}>{body}</MetricsProviderContext.Provider> : body;
  }
  const root = createRootRoute({ component: Page });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: '$' })])
  });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  return { fetch, router };
}

it('grants a non-admin-group operator cluster view and retains filters across tabs', async () => {
  const { router } = setup();
  expect((await screen.findByLabelText('Scope') as HTMLSelectElement).value).toBe('cluster');
  await screen.findByRole('cell', { name: 'team-b' });
  expect(await screen.findByText('CPU 60% / 80%')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Namespace'), { target: { value: 'team-a' } });
  await act(async () => { await router.navigate({ to: '/workloads/pods' }); });
  expect((screen.getByLabelText('Namespace', { selector: 'select' }) as HTMLSelectElement).value).toBe('team-a');
  expect(await screen.findByText('CrashLoopBackOff')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'broken' }));
  const detail = within(screen.getByRole('dialog'));
  expect(await detail.findByText('Pod event A')).toBeTruthy();
  expect(detail.queryByText('Unrelated event B')).toBeNull();
});

it('filters deployments by name and by main or init image, and returns to page 1', async () => {
  const image = (ns: string, name: string, containers?: object) => ({ ...deployment(ns), metadata: metadata(name, ns),
    spec: { replicas: 1, ...(containers ? { template: { spec: containers } } : {}) } });
  const items = [
    ...Array.from({ length: 6 }, (_, i) => image('team-a', 'plain-' + i)),
    image('team-a', 'main', { containers: [{ name: 'app', image: 'registry/Nginx:1' }] }),
    image('team-b', 'init', { containers: [{ name: 'app' }], initContainers: [{ name: 'setup', image: 'registry/migrate:2' }] })
  ];
  setup({ respond: path => path === '/apis/apps/v1/deployments' ? Response.json({ items }) : undefined });
  await screen.findByRole('button', { name: 'plain-0' });
  expect(within(screen.getByRole('navigation', { name: 'Workload types' })).getAllByRole('link')[0].textContent).toBe('Deployments');
  const names = () => within(screen.getByRole('region', { name: 'Deployments table' })).queryAllByRole('rowheader')
    .map(row => within(row).getByRole('button').textContent);
  const search = (value: string) => fireEvent.change(screen.getByLabelText('Filter deployments or images'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(names()).toEqual(['main', 'init']);
  search('nginx');
  expect(names()).toEqual(['main']);
  search('migrate');
  expect(names()).toEqual(['init']);
  search('PLAIN-3');
  expect(names()).toEqual(['plain-3']);
  search('absent');
  expect(screen.getByText('No deployments match the current filter.')).toBeTruthy();
  search('');
  expect(names()).toHaveLength(6);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.change(screen.getByLabelText('Namespace'), { target: { value: 'team-a' } });
  expect(names()[0]).toBe('plain-0');
  expect(screen.getByText('Showing 1–6 of 7 deployments')).toBeTruthy();
});

it('sends no list requests when the scope review fails', async () => {
  const { fetch } = setup({ failed: true });
  expect(await screen.findByText(/permissions could not be checked/)).toBeTruthy();
  expect(fetch.mock.calls.every(([, init]) => init?.method === 'POST')).toBe(true);
});

it('drops to the selected project after a cluster denial and a revoked review', async () => {
  const { fetch } = setup({ revoke: true });
  await waitFor(() => expect(screen.queryByLabelText('Scope')).toBeNull());
  expect(await screen.findByText('Project: team-a', { selector: 'p' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'web' })).toBeTruthy();
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/namespaces/team-a/deployments'))).toBe(true);
});

it('scales the exact namespace, cancels the HPA warning without writing and requires a namespace for creation', async () => {
  const { fetch } = setup();
  await screen.findByText('CPU 60% / 80%');
  const rows = within(screen.getByRole('region', { name: 'Deployments table' })).getAllByRole('row');
  const teamA = rows.find(row => within(row).queryByText('team-a'))!;
  const teamB = rows.find(row => within(row).queryByText('team-b'))!;
  fireEvent.click(await within(teamA).findByRole('button', { name: 'Scale' }));
  expect(within(screen.getByRole('dialog')).getByText(/may overwrite/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(fetch.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);
  fireEvent.click(await within(teamB).findByRole('button', { name: 'Scale' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Replica count'), { target: { value: '4' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Scale' }));
  await waitFor(() => expect(fetch.mock.calls.some(([url, options]) => options?.method === 'PATCH' && url.endsWith('/namespaces/team-b/deployments/web/scale'))).toBe(true));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(await screen.findByRole('button', { name: 'Create Deployment' }));
  expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true);
});

it.each([404, 503])('handles metrics %s without suppressing namespace-scoped pod data', async metricsStatus => {
  const { fetch } = setup({ allowed: false, metricsStatus, path: '/workloads/pods' });
  expect(await screen.findByText('CrashLoopBackOff')).toBeTruthy();
  expect(await screen.findByText(new RegExp('Usage unavailable.*' + metricsStatus))).toBeTruthy();
  expect(screen.queryByLabelText('Scope')).toBeNull();
  const paths = fetch.mock.calls.filter(([, options]) => options?.method === 'GET').map(([url]) => url);
  expect(paths.length).toBeGreaterThan(0);
  expect(paths.every(url => url.includes('/namespaces/team-a/'))).toBe(true);
});

it('renders usage from an injected metrics provider', async () => {
  const getPodMetrics = vi.fn(async (ns?: string) => ({ available: true, byPod: { [ns + '/broken']: { cpuNanoCores: 150_000_000, memoryBytes: 16 * 1024 ** 2 } } }));
  setup({ allowed: false, path: '/workloads/pods', provider: {
    id: 'fake', getPodMetrics, getNodeMetrics: async () => ({ available: true, byNode: {} })
  } });
  expect(await screen.findByText('150m')).toBeTruthy();
  expect(screen.getByText('16 Mi')).toBeTruthy();
  expect(getPodMetrics.mock.calls[0]?.[0]).toBe(namespace);
});

const claim = (name: string, ns: string, bound: boolean, uid = ns + ':' + name) => ({
  metadata: { ...metadata(name, ns), uid },
  spec: { volumeName: bound ? 'pv-' + ns : undefined, accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } } },
  status: bound ? { phase: 'Bound', capacity: { storage: '2Gi' } } : { phase: 'Pending' }
});
const volume = (ns: string) => ({
  metadata: { name: 'pv-' + ns, uid: 'pv-' + ns }, status: { phase: 'Bound' },
  spec: { capacity: { storage: '2Gi' }, persistentVolumeReclaimPolicy: 'Retain', claimRef: { namespace: ns, name: 'data', uid: ns + ':data' } }
});
function storage(path: string) {
  if (path === '/api/v1/persistentvolumes') return Response.json({ items: [volume('team-a'), volume('team-b')] });
  if (path.endsWith('/persistentvolumeclaims')) {
    const items = [claim('data', 'team-a', true), claim('data', 'team-b', true), claim('waiting', 'team-a', false)];
    return Response.json({ items: path.includes('/namespaces/') ? items.filter(item => path.includes('/' + item.metadata.namespace + '/')) : items });
  }
}
const gets = (fetch: ReturnType<typeof setup>['fetch']) =>
  fetch.mock.calls.filter(([, init]) => !init?.method || init.method === 'GET').map(([url]) => url.slice(base.length));
const secretTable = (...names: string[]) => Response.json({
  kind: 'Table', apiVersion: 'meta.k8s.io/v1', columnDefinitions: ['Name', 'Type', 'Data', 'Age'].map(name => ({ name })),
  rows: names.map(name => ({ cells: [name, 'Opaque', 3, '1d'], object: null }))
});
const secretObject = { kind: 'Secret', metadata: metadata('login'), data: { user: btoa('alpha-value'), password: btoa('bravo-value'), blob: btoa('\x00\xff') } };
const secretApi = (path: string) => path.endsWith('/secrets/login') ? Response.json(secretObject)
  : path.includes('/secrets?') ? secretTable('login') : undefined;

it('links a claim to its volume and opens the claim of a volume outside the namespace filter', async () => {
  const { router } = setup({ path: '/workloads/volume-claims', respond: storage });
  fireEvent.click(await screen.findByRole('link', { name: 'pv-team-a' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/workloads/volumes/pv-team-a'));
  expect(await screen.findByRole('dialog', { name: 'Volume · pv-team-a' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.change(screen.getByLabelText('Namespace'), { target: { value: 'team-a' } });
  expect(screen.getAllByRole('rowheader')).toHaveLength(2);
  fireEvent.click(screen.getByRole('link', { name: 'team-b/data' }));
  const detail = within(await screen.findByRole('dialog', { name: 'Volume claim · data' }));
  expect(await detail.findByText('team-b')).toBeTruthy();
  expect(detail.queryByRole('alert')).toBeNull();
  expect((screen.getByLabelText('Namespace', { selector: 'select' }) as HTMLSelectElement).value).toBe('team-a');
});

it('identifies a claim recreated after the volume was bound', async () => {
  setup({ path: '/workloads/volumes', respond: path => path === '/api/v1/persistentvolumeclaims'
    ? Response.json({ items: [claim('data', 'team-a', false, 'recreated')] }) : storage(path) });
  fireEvent.click(await screen.findByRole('link', { name: 'team-a/data' }));
  expect(await screen.findByText(/recreated with the same name/)).toBeTruthy();
});

it('shows volume names as text and denies volume and foreign claim URLs without any request', async () => {
  const first = setup({ allowed: false, path: '/workloads/volume-claims', respond: storage });
  expect(await screen.findByRole('cell', { name: 'pv-team-a' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'pv-team-a' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Volumes' })).toBeNull();
  for (const path of ['/workloads/volumes', '/workloads/volumes/pv-team-a', '/workloads/volume-claims/team-b/data']) {
    await act(async () => { await first.router.navigate({ to: path }); });
    expect(await screen.findByText('Access denied')).toBeTruthy();
  }
  expect(gets(first.fetch).every(path => path.includes('/namespaces/team-a/'))).toBe(true);
});

it('shows ConfigMap text and only the size of binary keys', async () => {
  setup({ path: '/workloads/configmaps', respond: path => path === '/api/v1/configmaps' ? Response.json({ items: [
    { metadata: metadata('settings'), data: { conf: 'mode=on' }, binaryData: { logo: btoa('\x00\x01\x02') } }
  ] }) : undefined });
  fireEvent.click(await screen.findByRole('button', { name: 'settings' }));
  const detail = within(screen.getByRole('dialog'));
  expect(detail.getByText('mode=on')).toBeTruthy();
  expect(detail.getByText('Binary data, 3 bytes')).toBeTruthy();
});

it('reveals one Secret value at a time and masks it again after closing', async () => {
  const { fetch } = setup({ allowed: false, path: '/workloads/secrets', respond: secretApi });
  const open = async () => { fireEvent.click(await screen.findByRole('button', { name: 'login' })); return within(screen.getByRole('dialog')); };
  await screen.findByRole('button', { name: 'login' });
  expect(gets(fetch).filter(path => path.includes('/secrets'))).toEqual(['/api/v1/namespaces/team-a/secrets?includeObject=None']);
  let detail = await open();
  fireEvent.click(await detail.findByRole('button', { name: 'Show password' }));
  expect(detail.getByText('bravo-value')).toBeTruthy();
  expect(detail.queryByText('alpha-value')).toBeNull();
  fireEvent.click(detail.getByRole('button', { name: 'Show blob' }));
  expect(detail.getByText('Binary data, 2 bytes')).toBeTruthy();
  fireEvent.click(detail.getByRole('button', { name: 'Close' }));
  detail = await open();
  await detail.findByRole('button', { name: 'Show password' });
  expect(detail.getAllByText('Value hidden')).toHaveLength(3);
});

it('allows listing Secrets without reading a single one', async () => {
  const { fetch } = setup({ allowed: false, path: '/workloads/secrets', respond: (path, init) => {
    if (path.endsWith('/selfsubjectaccessreviews')) {
      const { resource, verb } = JSON.parse(String(init?.body)).spec.resourceAttributes;
      if (resource === 'secrets') return Response.json({ status: { allowed: verb === 'list' } });
    }
    return secretApi(path);
  } });
  fireEvent.click(await screen.findByRole('button', { name: 'login' }));
  expect(await screen.findByText('Access denied')).toBeTruthy();
  expect(gets(fetch).some(path => path.endsWith('/secrets/login'))).toBe(false);
});

it('omits a denied namespace, marks the Secret list incomplete and lists only the filtered namespace', async () => {
  const { fetch } = setup({ path: '/workloads/secrets', respond: path => path.includes('/team-b/secrets')
    ? Response.json({}, { status: 403 }) : secretApi(path) });
  expect(await screen.findByText(/Results are incomplete.*team-b/)).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'Secrets table' })).getByRole('cell', { name: 'team-a' })).toBeTruthy();
  fetch.mockClear();
  fireEvent.change(screen.getByLabelText('Namespace'), { target: { value: 'team-a' } });
  await waitFor(() => expect(screen.queryByText(/Results are incomplete/)).toBeNull());
  expect(gets(fetch).filter(path => path.includes('/secrets')).every(path => path.includes('/team-a/'))).toBe(true);
});

it('ignores a late Secret list from the previous namespace', async () => {
  let release: (response: Response) => void = () => {};
  setup({ path: '/workloads/secrets', respond: path => path.includes('/team-b/secrets?')
    ? new Promise<Response>(resolve => { release = resolve; }) : secretApi(path) });
  await screen.findByRole('button', { name: 'login' });
  fireEvent.change(screen.getByLabelText('Namespace'), { target: { value: 'team-a' } });
  await act(async () => { release(secretTable('late')); });
  expect(await screen.findByRole('button', { name: 'login' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'late' })).toBeNull();
});

it('warns before Secret YAML and keeps parser output free of its content', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { fetch } = setup({ allowed: false, path: '/workloads/secrets', respond: secretApi });
  const reads = () => gets(fetch).filter(path => path.endsWith('/secrets/login')).length;
  fireEvent.click(await screen.findByRole('button', { name: 'YAML' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(reads()).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'YAML' }));
  expect(screen.queryByLabelText('Resource YAML')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show YAML' }));
  const editor = await screen.findByLabelText('Resource YAML');
  expect(reads()).toBe(1);
  fireEvent.change(editor, { target: { value: 'data:\n  key: "charlie-value' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/^The YAML is not valid at line \d+\.$/);
  fireEvent.change(editor, { target: { value: 'metadata: { name: other }\ndata: { key: !odd charlie-value }' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('The resource name must match the selected resource.')).toBeTruthy();
  expect(warn.mock.calls.flat().map(String).join()).not.toContain('charlie-value');
  warn.mockRestore();
});

it('hides Secrets without list permission and shows no error', async () => {
  const { fetch, router } = setup({ allowed: false, path: '/workloads/configmaps', respond: path =>
    path.endsWith('/selfsubjectaccessreviews') ? Response.json({ status: { allowed: false } }) : undefined });
  await screen.findByRole('region', { name: 'ConfigMaps table' });
  expect(screen.queryByRole('link', { name: 'Secrets' })).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => { await router.navigate({ to: '/workloads/secrets' }); });
  expect(await screen.findByText('Access denied')).toBeTruthy();
  expect(gets(fetch).some(path => path.includes('/secrets'))).toBe(false);
});
