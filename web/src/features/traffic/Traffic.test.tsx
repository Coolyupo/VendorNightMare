// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { Traffic } from './Traffic';

function renderTraffic(namespace: string | undefined, pathname: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => <Traffic namespace={namespace} pathname={pathname} />,
  });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [pathname] }),
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/' }),
      createRoute({ getParentRoute: () => root, path: '$' }),
    ]),
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Traffic page', () => {
  it('requests only the current project namespace and shows empty state even with default NetworkPolicy', async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        requested.push(url);
        if (url.endsWith('/namespaces/team-b/networkpolicies')) {
          return Response.json({
            items: [
              { metadata: { name: 'akuma-tenant-isolation', namespace: 'team-b' }, spec: { podSelector: {} } },
            ],
          });
        }
        return Response.json({ items: [] });
      }),
    );

    renderTraffic('team-b', '/traffic');

    expect(
      await screen.findByText('No Ingresses, Services, or Endpoints are configured in team-b.'),
    ).toBeTruthy();
    expect(screen.getByText(/This project has 1 NetworkPolicy/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View Network Policies' })).toBeTruthy();

    expect(requested.every((u) => u.includes('/namespaces/team-b/'))).toBe(true);
  });

  it('distinguishes read failures from empty state and reports partial 403 without blocking other resources', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/namespaces/team-a/endpointslices')) {
          return Response.json({ message: 'Forbidden' }, { status: 403 });
        }
        if (url.endsWith('/namespaces/team-a/services')) {
          return Response.json({
            items: [
              {
                metadata: { name: 'api', namespace: 'team-a' },
                spec: { type: 'ClusterIP', ports: [{ port: 80 }] },
              },
            ],
          });
        }
        return Response.json({ items: [] });
      }),
    );

    renderTraffic('team-a', '/traffic');

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/Could not load Endpoints/)).toBeTruthy();
    expect(screen.queryByText(/No Ingresses, Services, or Endpoints/)).toBeNull();
    expect(await screen.findByRole('button', { name: /Service api/ })).toBeTruthy();
  });

  it('hides write buttons for read-only users in Services tab', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/selfsubjectrulesreviews')) {
          return Response.json({
            status: {
              resourceRules: [
                { apiGroups: [''], resources: ['services'], verbs: ['get', 'list', 'watch'] },
              ],
            },
          });
        }
        if (url.endsWith('/namespaces/team-a/services')) {
          return Response.json({
            items: [
              {
                metadata: { name: 'web', namespace: 'team-a' },
                spec: { type: 'ClusterIP', clusterIP: '10.96.0.10', ports: [{ port: 80, targetPort: 8080 }] },
              },
            ],
          });
        }
        return Response.json({ items: [] });
      }),
    );

    renderTraffic('team-a', '/traffic/services');

    expect(await screen.findByRole('rowheader', { name: 'web' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'YAML' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create Service' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('disables Pod YAML and Delete actions for cross-namespace or stale-UID EndpointSlice references even for admins', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/selfsubjectrulesreviews')) {
          return Response.json({
            status: { resourceRules: [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }] },
          });
        }
        if (url.endsWith('/selfsubjectaccessreviews')) {
          return Response.json({ status: { allowed: true } });
        }
        if (url.endsWith('/namespaces/team-a/services')) {
          return Response.json({
            items: [
              { metadata: { name: 'cross-svc', namespace: 'team-a' }, spec: { ports: [{ port: 80 }] } },
              { metadata: { name: 'stale-svc', namespace: 'team-a' }, spec: { ports: [{ port: 80 }] } },
              { metadata: { name: 'live-svc', namespace: 'team-a' }, spec: { ports: [{ port: 80 }] } },
            ],
          });
        }
        if (url.endsWith('/namespaces/team-a/endpointslices')) {
          return Response.json({
            items: [
              {
                metadata: {
                  name: 'cross-slice',
                  namespace: 'team-a',
                  labels: { 'kubernetes.io/service-name': 'cross-svc' },
                },
                endpoints: [
                  {
                    addresses: ['10.0.2.8'],
                    targetRef: { kind: 'Pod', name: 'web', namespace: 'team-b' },
                  },
                ],
              },
              {
                metadata: {
                  name: 'stale-slice',
                  namespace: 'team-a',
                  labels: { 'kubernetes.io/service-name': 'stale-svc' },
                },
                endpoints: [
                  {
                    addresses: ['10.0.1.99'],
                    targetRef: { kind: 'Pod', name: 'web', namespace: 'team-a', uid: 'uid-old' },
                  },
                ],
              },
              {
                metadata: {
                  name: 'live-slice',
                  namespace: 'team-a',
                  labels: { 'kubernetes.io/service-name': 'live-svc' },
                },
                endpoints: [
                  {
                    addresses: ['10.0.1.7'],
                    targetRef: { kind: 'Pod', name: 'web', namespace: 'team-a', uid: 'uid-live' },
                  },
                ],
              },
            ],
          });
        }
        if (url.endsWith('/namespaces/team-a/pods')) {
          return Response.json({
            items: [
              {
                metadata: { name: 'web', namespace: 'team-a', uid: 'uid-live', labels: { app: 'web' } },
                status: { phase: 'Running', podIP: '10.0.1.7' },
              },
            ],
          });
        }
        if (url.endsWith('/namespaces/team-a/networkpolicies')) {
          return Response.json({
            items: [
              {
                metadata: { name: 'allow-web', namespace: 'team-a' },
                spec: { podSelector: { matchLabels: { app: 'web' } }, policyTypes: ['Ingress'] },
              },
            ],
          });
        }
        return Response.json({ items: [] });
      }),
    );

    renderTraffic('team-a', '/traffic');

    const crossPodBtn = await screen.findByRole('button', { name: /Pod web, 10\.0\.2\.8/ });
    fireEvent.click(crossPodBtn);
    const crossSummary = screen.getByRole('region', { name: 'Selected node summary' });
    expect(within(crossSummary).getByText(/10\.0\.2\.8/)).toBeTruthy();
    expect(within(crossSummary).queryByText(/10\.0\.1\.7/)).toBeNull();
    expect(within(crossSummary).getByText(/resource actions are disabled/i)).toBeTruthy();
    expect(within(crossSummary).queryByRole('button', { name: 'YAML' })).toBeNull();
    expect(within(crossSummary).queryByRole('button', { name: 'Delete' })).toBeNull();

    const stalePodBtn = screen.getByRole('button', { name: /Pod web, 10\.0\.1\.99/ });
    fireEvent.click(stalePodBtn);
    const staleSummary = screen.getByRole('region', { name: 'Selected node summary' });
    expect(within(staleSummary).getByText(/10\.0\.1\.99/)).toBeTruthy();
    expect(within(staleSummary).getByText(/resource actions are disabled/i)).toBeTruthy();
    expect(within(staleSummary).queryByRole('button', { name: 'YAML' })).toBeNull();
    expect(within(staleSummary).queryByRole('button', { name: 'Delete' })).toBeNull();

    const livePodBtn = screen.getByRole('button', { name: /Pod web, 10\.0\.1\.7/ });
    fireEvent.click(livePodBtn);
    const liveSummary = screen.getByRole('region', { name: 'Selected node summary' });
    expect(await within(liveSummary).findByRole('button', { name: 'YAML' })).toBeTruthy();
    expect(await within(liveSummary).findByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('sends DeleteOptions preconditions.uid frozen at confirm open and rejects deleting a same-name replacement Pod', async () => {
    let serverPodUid = 'uid-live';
    const deletePayloads: unknown[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/selfsubjectrulesreviews')) {
          return Response.json({
            status: { resourceRules: [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }] },
          });
        }
        if (url.endsWith('/selfsubjectaccessreviews')) {
          return Response.json({ status: { allowed: true } });
        }
        if (url.endsWith('/namespaces/team-a/services')) {
          return Response.json({
            items: [{ metadata: { name: 'web', namespace: 'team-a' }, spec: { ports: [{ port: 80 }] } }],
          });
        }
        if (url.endsWith('/namespaces/team-a/endpointslices')) {
          return Response.json({
            items: [
              {
                metadata: {
                  name: 'web-slice',
                  namespace: 'team-a',
                  labels: { 'kubernetes.io/service-name': 'web' },
                },
                endpoints: [
                  {
                    addresses: ['10.0.1.7'],
                    targetRef: { kind: 'Pod', name: 'web', namespace: 'team-a', uid: 'uid-live' },
                  },
                ],
              },
            ],
          });
        }
        if (url.endsWith('/namespaces/team-a/pods') && (!init?.method || init.method === 'GET')) {
          return Response.json({
            items: [
              {
                metadata: { name: 'web', namespace: 'team-a', uid: serverPodUid, labels: { app: 'web' } },
                status: { phase: 'Running', podIP: '10.0.1.7' },
              },
            ],
          });
        }
        if (url.endsWith('/namespaces/team-a/pods/web') && init?.method === 'DELETE') {
          const parsed = init.body ? JSON.parse(String(init.body)) : null;
          deletePayloads.push(parsed);
          if (parsed?.preconditions?.uid !== serverPodUid) {
            return Response.json(
              { message: 'Precondition failed: Pod UID changed' },
              { status: 409 },
            );
          }
          return Response.json({ status: 'Success' });
        }
        return Response.json({ items: [] });
      }),
    );

    renderTraffic('team-a', '/traffic');

    const podBtn = await screen.findByRole('button', { name: /Pod web, 10\.0\.1\.7/ });
    fireEvent.click(podBtn);
    const summary = screen.getByRole('region', { name: 'Selected node summary' });
    fireEvent.click(await within(summary).findByRole('button', { name: 'Delete' }));

    const dialog = screen.getByRole('dialog', { name: 'Delete web' });
    // Pod is recreated with the same name and a new UID while the confirmation dialog is open
    serverPodUid = 'uid-replaced';

    fireEvent.change(within(dialog).getByLabelText('Resource name'), { target: { value: 'web' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(deletePayloads).toHaveLength(1));
    expect(deletePayloads[0]).toEqual({
      apiVersion: 'v1',
      kind: 'DeleteOptions',
      preconditions: { uid: 'uid-live' },
    });
    expect(await within(dialog).findByText(/Precondition failed: Pod UID changed/)).toBeTruthy();
    expect(serverPodUid).toBe('uid-replaced');
  });
});
