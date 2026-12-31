// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider, useRouterState } from '@tanstack/react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { base, identify } from '../../api/client';
import { MetricsProviderContext, type MetricsProvider } from '../../api/metrics';
import { Workloads } from './Workloads';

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

function setup({ allowed = true, failed = false, revoke = false, metricsStatus, provider, path = '/workloads' }: {
  allowed?: boolean; failed?: boolean; revoke?: boolean; metricsStatus?: number; provider?: MetricsProvider; path?: string;
} = {}) {
  identify({ user: { username: 'operator', groups: ['developers'] }, csrfToken: 'fixture' });
  let grant = allowed;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const currentPath = url.slice(base.length);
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
