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

describe('Path simulation', () => {
  const meta = (name: string, namespace: string) => ({ name, namespace, uid: `${namespace}-${name}`, labels: { app: name } });
  const running = (name: string, namespace: string) => ({
    metadata: meta(name, namespace), spec: { containers: [{ name: 'main' }] }, status: { phase: 'Running' },
  });

  function setup({ deny = () => false, policies = [] }: {
    deny?: (attributes: { resource: string; verb: string; namespace?: string; name?: string }) => boolean;
    policies?: unknown[];
  } = {}) {
    const reads: string[] = [];
    const lists: Record<string, unknown[]> = {
      '/api/v1/namespaces': ['team-a', 'team-b'].map((name) => ({ metadata: { name } })),
      '/api/v1/namespaces/team-a/pods': [running('web', 'team-a'), running('client', 'team-a')],
      '/api/v1/namespaces/team-b/pods': [running('remote', 'team-b')],
      '/api/v1/namespaces/team-a/services': [
        { metadata: meta('web', 'team-a'), spec: { selector: { app: 'web' }, ports: [{ port: 80 }] } },
        { metadata: meta('api', 'team-a'), spec: { ports: [{ port: 80 }, { port: 81 }] } },
      ],
      '/apis/discovery.k8s.io/v1/namespaces/team-a/endpointslices': [{
        metadata: { name: 'web-1', namespace: 'team-a', labels: { 'kubernetes.io/service-name': 'web' } }, ports: [{ port: 8080 }],
        endpoints: [{ addresses: ['10.0.0.1'], targetRef: { kind: 'Pod', name: 'web', namespace: 'team-a', uid: 'team-a-web' } }],
      }],
      '/apis/networking.k8s.io/v1/namespaces/team-a/ingresses': [{
        metadata: meta('site', 'team-a'), spec: { defaultBackend: { service: { name: 'web', port: { number: 80 } } } },
      }],
      '/apis/networking.k8s.io/v1/namespaces/team-a/networkpolicies': policies,
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace('/k8s/clusters/local', '');
      if (path.endsWith('/selfsubjectaccessreviews')) {
        return Response.json({ status: { allowed: !deny(JSON.parse(String(init?.body)).spec.resourceAttributes) } });
      }
      if (path.endsWith('/selfsubjectrulesreviews')) return Response.json({ status: { resourceRules: [] } });
      reads.push(path);
      const named = /^\/api\/v1\/namespaces\/([^/]+)$/.exec(path)?.[1];
      if (named) return Response.json({ metadata: { name: named, labels: { team: named } } });
      return Response.json({ items: lists[path] ?? [] });
    }));
    renderTraffic('team-a', '/traffic');
    return reads;
  }
  const choose = (label: string, option: string | RegExp) => {
    const select = screen.getByLabelText(label) as HTMLSelectElement;
    const found = [...select.options].find((o) => typeof option === 'string' ? o.text === option : option.test(o.text));
    expect(found, `${label}: ${option}`).toBeTruthy();
    fireEvent.change(select, { target: { value: found!.value } });
  };
  const run = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Simulate' }));
    return within(await screen.findByRole('region', { name: 'Simulation result' }));
  };
  const statusOf = (step: string) => document.querySelector(`[data-segment="${step}"] .traffic-path-badge`)?.textContent;
  const states = () => [...document.querySelectorAll<HTMLElement>('[data-node-id]')]
    .filter((node) => node.dataset.state?.startsWith('path-')).map((node) => node.dataset.nodeId);

  it('explains a blocked Ingress path, marks it on the graph and withdraws it when the choice changes', async () => {
    setup({ policies: [{ metadata: { name: 'deny-in', namespace: 'team-a' }, spec: { podSelector: {} } }] });
    await screen.findByText(/inferred from cluster configuration.*CiliumNetworkPolicy is not included/);
    const [panel, flows, graph] = ['Path simulation', 'Service flows', 'Traffic topology'].map((name) => screen.getByRole('region', { name }));
    expect(panel.compareDocumentPosition(flows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(flows.compareDocumentPosition(graph) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const manual = screen.getByRole('button', { name: /Service api/ });
    fireEvent.click(manual);
    choose('Source type', 'Ingress rule');
    choose('Source rule', /^site/);
    expect((screen.getByLabelText('Destination Service') as HTMLSelectElement).value).toBe('web');
    const result = await run();
    expect(result.getByText('NetworkPolicy: team-a/deny-in')).toBeTruthy();
    expect(['rule', 'service', 'endpoint', 'egress', 'ingress'].map(statusOf)).toEqual(['Allowed', 'Allowed', 'Allowed', 'Undetermined', 'Blocked']);
    expect(result.getByText(/Select the ingress controller Pod/)).toBeTruthy();
    expect(manual.getAttribute('aria-pressed')).toBe('false');
    expect(states()).toEqual(['ingress/site/default', 'service/web', 'endpoints/web-1', 'pod/web', 'policy/deny-in']);
    fireEvent.click(manual);
    expect(states()).toEqual([]);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(states()).toHaveLength(5);
    choose('Destination Service', 'api');
    expect(states()).toEqual([]);
    expect(screen.queryByRole('region', { name: 'Simulation result' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Simulate' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reads another namespace only as far as the path needs', async () => {
    const reads = setup({ policies: [{ metadata: { name: 'from-b', namespace: 'team-a' }, spec: {
      podSelector: {}, ingress: [{ from: [{ namespaceSelector: { matchLabels: { team: 'team-b' } } }] }],
    } }] });
    await screen.findByRole('option', { name: 'team-b' });
    choose('Source namespace', 'team-b');
    await screen.findByRole('option', { name: 'remote' });
    expect(reads.some((path) => path.endsWith('/team-b/networkpolicies') || path.endsWith('/namespaces/team-b'))).toBe(false);
    choose('Source Pod', 'remote');
    choose('Destination Service', 'web');
    const result = await run();
    expect(result.getByText('Every step allows this traffic.')).toBeTruthy();
    expect(reads.filter((path) => path.includes('team-b')).sort()).toEqual([
      '/api/v1/namespaces/team-b', '/api/v1/namespaces/team-b/pods', '/apis/networking.k8s.io/v1/namespaces/team-b/networkpolicies',
    ]);
    const source = screen.getByRole('button', { name: /Pod remote, Simulation source/ });
    fireEvent.click(source);
    const summary = within(screen.getByRole('region', { name: 'Selected node summary' }));
    expect(summary.getByText(/not part of the discovered topology/)).toBeTruthy();
    expect(summary.queryByRole('button', { name: 'YAML' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear simulation' }));
    expect(screen.queryByRole('button', { name: /Simulation source/ })).toBeNull();
  });

  it('does not request Pods of a namespace without permission', async () => {
    const reads = setup({ deny: ({ resource, namespace }) => resource === 'namespaces' || namespace === 'team-b' });
    const field = await screen.findByLabelText('Source namespace');
    fireEvent.change(field, { target: { value: 'Not valid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load Pods' }));
    expect(screen.getByRole('alert').textContent).toBe('Enter a valid namespace name.');
    fireEvent.change(field, { target: { value: 'team-b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load Pods' }));
    expect(await screen.findByText('You do not have permission to list Pods in team-b.')).toBeTruthy();
    expect(reads.some((path) => path.includes('team-b') || path === '/api/v1/namespaces')).toBe(false);
  });

  it.each([
    ['NetworkPolicies in the source namespace', 'networkpolicies', 'egress', 'NetworkPolicies in team-b'],
    ['namespace labels', 'namespaces', 'ingress', 'the labels of namespace team-b'],
  ])('is undetermined without permission to read %s', async (_name, denied, step, what) => {
    const reads = setup({
      deny: ({ resource, verb, namespace }) => resource === denied && namespace === 'team-b' && verb !== 'watch',
      policies: [{ metadata: { name: 'from-b', namespace: 'team-a' }, spec: {
        podSelector: {}, ingress: [{ from: [{ namespaceSelector: { matchLabels: { team: 'team-b' } } }] }],
      } }],
    });
    await screen.findByRole('option', { name: 'team-b' });
    choose('Source namespace', 'team-b');
    await screen.findByRole('option', { name: 'remote' });
    choose('Source Pod', 'remote');
    choose('Destination Service', 'web');
    const result = await run();
    expect(statusOf(step)).toBe('Undetermined');
    expect(result.getByText(`You do not have permission to read ${what}.`)).toBeTruthy();
    expect(reads.some((path) => path.endsWith(denied === 'namespaces' ? '/namespaces/team-b' : '/team-b/networkpolicies'))).toBe(false);
  });
});
