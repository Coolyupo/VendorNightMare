// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useRouterState,
} from '@tanstack/react-router';
import type { Resource } from '../../api/discovery';
import { Explorer } from './Explorer';

function makeResources(): Resource[] {
  const verbs = ['get', 'list', 'watch', 'create', 'update', 'delete'];
  return [
    // Excluded requirement-28 types
    { group: '', version: 'v1', name: 'pods', kind: 'Pod', namespaced: true, verbs },
    { group: 'apps', version: 'v1', name: 'deployments', kind: 'Deployment', namespaced: true, verbs },
    { group: 'autoscaling', version: 'v2', name: 'horizontalpodautoscalers', kind: 'HorizontalPodAutoscaler', namespaced: true, verbs },
    { group: '', version: 'v1', name: 'persistentvolumeclaims', kind: 'PersistentVolumeClaim', namespaced: true, verbs },
    { group: '', version: 'v1', name: 'persistentvolumes', kind: 'PersistentVolume', namespaced: false, verbs },
    { group: '', version: 'v1', name: 'configmaps', kind: 'ConfigMap', namespaced: true, verbs },
    { group: '', version: 'v1', name: 'secrets', kind: 'Secret', namespaced: true, verbs },
    { group: 'networking.k8s.io', version: 'v1', name: 'ingresses', kind: 'Ingress', namespaced: true, verbs },
    { group: 'extensions', version: 'v1beta1', name: 'ingresses', kind: 'Ingress', namespaced: true, verbs },
    { group: '', version: 'v1', name: 'services', kind: 'Service', namespaced: true, verbs },
    { group: '', version: 'v1', name: 'endpoints', kind: 'Endpoints', namespaced: true, verbs },
    { group: 'discovery.k8s.io', version: 'v1', name: 'endpointslices', kind: 'EndpointSlice', namespaced: true, verbs },
    { group: 'networking.k8s.io', version: 'v1', name: 'networkpolicies', kind: 'NetworkPolicy', namespaced: true, verbs },
    { group: 'tenancy.akuma.io', version: 'v1alpha1', name: 'tenants', kind: 'Tenant', namespaced: false, verbs },
    { group: 'iam.akuma.io', version: 'v1alpha1', name: 'users', kind: 'User', namespaced: false, verbs },
    { group: 'iam.akuma.io', version: 'v1alpha1', name: 'groups', kind: 'Group', namespaced: false, verbs },
    // Included resources
    { group: 'apps', version: 'v1', name: 'statefulsets', kind: 'StatefulSet', namespaced: true, verbs },
    { group: 'demo.io', version: 'v1', name: 'widgets', kind: 'Widget', namespaced: true, verbs },
    // Third-party CRD sharing the kind 'Service' must NOT be excluded
    { group: 'custom.example.com', version: 'v1', name: 'services', kind: 'Service', namespaced: true, verbs },
    // Cluster-scoped resources subject to SSAR check
    { group: '', version: 'v1', name: 'nodes', kind: 'Node', namespaced: false, verbs },
    { group: 'storage.k8s.io', version: 'v1', name: 'storageclasses', kind: 'StorageClass', namespaced: false, verbs },
  ];
}

function renderExplorer(resources: Resource[], initialPath = '/explorer') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Host() {
    const pathname = useRouterState({ select: (s) => s.location.pathname });
    return (
      <Explorer
        resources={resources}
        isLoading={false}
        namespace="team-a"
        pathname={pathname}
      />
    );
  }
  const root = createRootRoute({ component: Host });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [initialPath] }),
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

describe('Explorer', () => {
  it('groups eligible resources, excludes requirement 28 types, keeps third-party same-kind CRDs, filters by search, and hides denied cluster resources', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        const res = body.spec?.resourceAttributes?.resource;
        return Response.json({ status: { allowed: res === 'storageclasses' } });
      }),
    );

    renderExplorer(makeResources());

    // Allowed cluster resource appears; denied cluster resource (Node) does not
    expect(await screen.findByRole('link', { name: /StorageClass/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Node/ })).toBeNull();

    // Categories are rendered
    const workloads = screen.getByRole('region', { name: 'Workloads' });
    expect(within(workloads).getByRole('link', { name: /StatefulSet/ })).toBeTruthy();

    const custom = screen.getByRole('region', { name: 'Custom resources' });
    expect(within(custom).getByRole('link', { name: /Widget/ })).toBeTruthy();
    // Third-party Service CRD is preserved!
    expect(within(custom).getByRole('link', { name: /Service.*custom\.example\.com/ })).toBeTruthy();

    // Requirement 28 excluded resources are absent
    for (const forbidden of [
      'Pod',
      'Deployment',
      'HorizontalPodAutoscaler',
      'PersistentVolumeClaim',
      'PersistentVolume',
      'ConfigMap',
      'Secret',
      'Ingress',
      'Endpoints',
      'EndpointSlice',
      'NetworkPolicy',
      'Tenant',
      'User',
      'Group',
    ]) {
      expect(screen.queryByText(forbidden, { exact: true })).toBeNull();
    }

    // Search filters down to Widget only
    const input = screen.getByLabelText('Search resources');
    fireEvent.change(input, { target: { value: 'widget' } });
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /Widget/ })).toBeTruthy();

    // No match message
    fireEvent.change(input, { target: { value: 'does-not-exist' } });
    expect(screen.getByText(/No resources match/)).toBeTruthy();
  });

  it('pages each category on its own and never counts a denied resource', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const { resource } = JSON.parse(String(init?.body)).spec.resourceAttributes;
      return Response.json({ status: { allowed: resource !== 'nodes' } });
    }));
    const kinds = (group: string, prefix: string): Resource[] => Array.from({ length: 7 }, (_, i) => ({
      group, version: 'v1', name: `${prefix.toLowerCase()}${i}s`, kind: prefix + i, namespaced: true, verbs: ['list'],
    }));
    const cluster = (name: string, kind: string): Resource => ({ group: '', version: 'v1', name, kind, namespaced: false, verbs: ['list'] });
    renderExplorer([...kinds('batch', 'Task'), ...kinds('demo.io', 'Gadget'), cluster('nodes', 'Node'), cluster('namespaces', 'Namespace')]);
    const region = (name: string) => within(screen.getByRole('region', { name }));
    expect(await screen.findByRole('link', { name: /^Namespace\s*namespaces/ })).toBeTruthy();
    expect(region('Cluster').getByText('1 kind')).toBeTruthy();
    fireEvent.click(region('Workloads').getByRole('button', { name: 'Next' }));
    expect(region('Workloads').getAllByRole('link')).toHaveLength(1);
    expect(region('Custom resources').getAllByRole('link')).toHaveLength(6);
    fireEvent.change(screen.getByLabelText('Search resources'), { target: { value: 'task' } });
    expect(region('Workloads').getByText('Showing 1–6 of 7 kinds')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Custom resources' })).toBeNull();
  });

  it('reports failed cluster permission checks and allows retry', async () => {
    let failCheck = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (failCheck) return Response.json({ message: 'Server error' }, { status: 500 });
        return Response.json({ status: { allowed: true } });
      }),
    );

    renderExplorer(makeResources());

    expect(await screen.findByText(/Could not check permissions for 2 cluster resources/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Node/ })).toBeNull();

    failCheck = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: /Node/ })).toBeTruthy();
  });

  it('never issues any Secret API request when opening /explorer/core/secrets directly', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () =>
      Response.json({ status: { allowed: true } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    renderExplorer(makeResources(), '/explorer/core/secrets');

    expect(
      await screen.findByText(
        'This resource has its own dedicated page and is not available in Explorer.',
      ),
    ).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/secrets'))).toBe(false);
  });
});
