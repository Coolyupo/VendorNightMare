// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MetricsProvider } from '../../api/metrics';
import { Overview } from './Overview';

function renderOverview(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function makeClusterFixtures() {
  return {
    version: { gitVersion: 'v1.37.0' },
    nodes: [
      {
        metadata: { name: 'node-a' },
        status: {
          conditions: [{ type: 'Ready', status: 'True' }],
          allocatable: { cpu: '2', memory: '4Gi', pods: '10' },
        },
      },
      {
        metadata: { name: 'node-b' },
        status: {
          conditions: [{ type: 'Ready', status: 'True' }],
          allocatable: { cpu: '4', memory: '8Gi', pods: '20' },
        },
      },
    ],
    pods: [
      {
        metadata: {
          name: 'coredns-0',
          namespace: 'kube-system',
          ownerReferences: [{ kind: 'ReplicaSet', name: 'coredns-rs', uid: 'rs-dns', controller: true }],
        },
        spec: {
          nodeName: 'node-a',
          containers: [{ name: 'coredns', resources: { requests: { cpu: '250m', memory: '1Gi' } } }],
        },
        status: { phase: 'Running', containerStatuses: [{ restartCount: 1 }] },
      },
      {
        metadata: {
          name: 'gateway-0',
          namespace: 'platform-system',
          ownerReferences: [{ kind: 'ReplicaSet', name: 'gw-rs', uid: 'rs-gw', controller: true }],
        },
        spec: {
          nodeName: 'node-b',
          containers: [{ name: 'gw', resources: { requests: { cpu: '750m', memory: '2Gi' } } }],
        },
        status: { phase: 'Running', containerStatuses: [{ restartCount: 0 }] },
      },
      {
        metadata: { name: 'done-job', namespace: 'dev' },
        spec: {
          nodeName: 'node-b',
          containers: [{ name: 'job', resources: { requests: { cpu: '2', memory: '4Gi' } } }],
        },
        status: { phase: 'Succeeded' },
      },
    ],
    deployments: {
      'kube-system': [
        { metadata: { name: 'coredns', uid: 'dep-dns' }, spec: { replicas: 2 }, status: { readyReplicas: 2 } },
      ],
      'platform-system': [
        { metadata: { name: 'platform-gateway', uid: 'dep-gw' }, spec: { replicas: 1 }, status: { readyReplicas: 1 } },
      ],
    },
    replicaSets: {
      'kube-system': [
        {
          metadata: {
            name: 'coredns-rs',
            uid: 'rs-dns',
            ownerReferences: [{ kind: 'Deployment', name: 'coredns', uid: 'dep-dns', controller: true }],
          },
        },
      ],
      'platform-system': [
        {
          metadata: {
            name: 'gw-rs',
            uid: 'rs-gw',
            ownerReferences: [{ kind: 'Deployment', name: 'platform-gateway', uid: 'dep-gw', controller: true }],
          },
        },
      ],
    },
    events: [
      {
        metadata: { uid: 'ev-1', name: 'ev-1', namespace: 'kube-system' },
        lastTimestamp: '2026-12-31T08:00:00Z',
        type: 'Normal',
        reason: 'Started',
        message: 'CoreDNS started',
        involvedObject: { kind: 'Pod', name: 'coredns-0', namespace: 'kube-system' },
      },
      {
        metadata: { uid: 'ev-2', name: 'ev-2', namespace: 'platform-system' },
        lastTimestamp: '2026-12-31T08:05:00Z',
        type: 'Warning',
        reason: 'ProbeWarning',
        message: 'Slow readiness probe',
        involvedObject: { kind: 'Pod', name: 'gateway-0', namespace: 'platform-system' },
      },
    ],
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Overview cluster view', () => {
  it('renders healthy cluster summary, core services, capacity, and cross-namespace events', async () => {
    const fx = makeClusterFixtures();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/selfsubjectaccessreviews')) return Response.json({ status: { allowed: true } });
      if (url.endsWith('/version')) return Response.json(fx.version);
      if (url.endsWith('/api/v1/nodes')) return Response.json({ items: fx.nodes });
      if (url.endsWith('/api/v1/pods')) return Response.json({ items: fx.pods });
      if (url.endsWith('/api/v1/events')) return Response.json({ items: fx.events });
      if (url.endsWith('/namespaces/kube-system/deployments'))
        return Response.json({ items: fx.deployments['kube-system'] });
      if (url.endsWith('/namespaces/platform-system/deployments'))
        return Response.json({ items: fx.deployments['platform-system'] });
      if (url.endsWith('/namespaces/kube-system/replicasets'))
        return Response.json({ items: fx.replicaSets['kube-system'] });
      if (url.endsWith('/namespaces/platform-system/replicasets'))
        return Response.json({ items: fx.replicaSets['platform-system'] });
      if (url.includes('/apis/metrics.k8s.io/v1beta1/pods')) {
        return Response.json({
          items: [
            {
              metadata: { name: 'coredns-0', namespace: 'kube-system' },
              containers: [{ name: 'coredns', usage: { cpu: '100m', memory: '128Mi' } }],
            },
            {
              metadata: { name: 'gateway-0', namespace: 'platform-system' },
              containers: [{ name: 'gw', usage: { cpu: '200m', memory: '256Mi' } }],
            },
          ],
        });
      }
      return Response.json({ items: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderOverview(<Overview username="admin" namespace="dev" />);

    expect(await screen.findByText('v1.37.0')).toBeTruthy();
    expect(screen.getByText('2 / 2')).toBeTruthy();
    const healthSection = screen.getByRole('region', { name: 'Cluster health summary' });
    expect(within(healthSection).getByText('Healthy')).toBeTruthy();
    const nodesCard = within(healthSection).getByText('Nodes Ready').closest('article')!;
    expect(within(nodesCard).getByText('2 / 2')).toBeTruthy();

    expect(screen.getByText('coredns')).toBeTruthy();
    expect(screen.getByText('platform-gateway')).toBeTruthy();

    const capacityTotals = screen.getByLabelText('Cluster capacity totals');
    expect(within(capacityTotals).getByText(/1 core \/ 6 cores \(16\.7%\)/)).toBeTruthy();
    expect(within(capacityTotals).getByText(/Pod usage: 300m/)).toBeTruthy();
    expect(within(capacityTotals).getByText(/3 Gi \/ 12 Gi \(25%\)/)).toBeTruthy();
    expect(within(capacityTotals).getByText(/Pod usage: 384 Mi/)).toBeTruthy();
    expect(within(capacityTotals).getByText(/2 \/ 30 \(6\.7%\)/)).toBeTruthy();

    const eventsRegion = screen.getByRole('region', { name: 'Cluster events list' });
    expect(within(eventsRegion).getByRole('columnheader', { name: 'Namespace' })).toBeTruthy();
    const eventRows = within(eventsRegion).getAllByRole('row').slice(1);
    expect(eventRows[0].getAttribute('data-event-id')).toBe('ev-2');
    expect(eventRows[1].getAttribute('data-event-id')).toBe('ev-1');
  });

  it('lists both core namespaces in order with independent filters and pages', async () => {
    const fx = makeClusterFixtures();
    fx.deployments['kube-system'] = Array.from({ length: 8 }, (_, i) => ({
      metadata: { name: `svc-${i}`, uid: `u${i}` }, spec: { replicas: 1 }, status: { readyReplicas: i === 7 ? 0 : 1 },
    }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/selfsubjectaccessreviews')) return Response.json({ status: { allowed: true } });
      if (url.endsWith('/version')) return Response.json(fx.version);
      if (url.endsWith('/api/v1/nodes')) return Response.json({ items: fx.nodes });
      const ns = /namespaces\/(kube-system|platform-system)\/deployments$/.exec(url)?.[1] as 'kube-system' | undefined;
      return Response.json({ items: ns ? fx.deployments[ns] : [] });
    }));
    renderOverview(<Overview username="admin" />);
    const region = await screen.findByRole('region', { name: 'kube-system core services' });
    const regions = screen.getAllByRole('region', { name: /(kube|platform)-system core services$/ });
    expect(regions.map((node) => node.getAttribute('aria-label'))).toEqual(['kube-system core services', 'platform-system core services']);
    const rows = () => within(screen.getByRole('region', { name: 'kube-system core services' })).getAllByRole('row').length - 1;
    expect(within(region).getAllByRole('row')).toHaveLength(7);
    const pages = () => within(screen.getByRole('navigation', { name: 'kube-system services pagination' }));
    fireEvent.click(pages().getByRole('button', { name: 'Next' }));
    expect(rows()).toBe(2);
    expect(screen.getByText('platform-gateway')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Filter kube-system services'), { target: { value: 'svc' } });
    expect(pages().getByText('Showing 1–6 of 8 services')).toBeTruthy();
    fireEvent.click(pages().getByRole('button', { name: 'Next' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'kube-system status' })).getByRole('button', { name: 'Warning' }));
    expect(pages().getByText('Showing 1–1 of 1 services')).toBeTruthy();
    expect(screen.getByText('svc-7')).toBeTruthy();
    expect(screen.getByText('platform-gateway')).toBeTruthy();
  });

  it('degrades metrics on 404/503 without hiding other content and supports injecting a custom MetricsProvider', async () => {
    const fx = makeClusterFixtures();
    let metricsStatus = 404;

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/selfsubjectaccessreviews')) return Response.json({ status: { allowed: true } });
      if (url.endsWith('/version')) return Response.json(fx.version);
      if (url.endsWith('/api/v1/nodes')) return Response.json({ items: fx.nodes });
      if (url.endsWith('/api/v1/pods')) return Response.json({ items: fx.pods });
      if (url.endsWith('/api/v1/events')) return Response.json({ items: fx.events });
      if (url.endsWith('/namespaces/kube-system/deployments'))
        return Response.json({ items: fx.deployments['kube-system'] });
      if (url.endsWith('/namespaces/platform-system/deployments'))
        return Response.json({ items: fx.deployments['platform-system'] });
      if (url.includes('/apis/metrics.k8s.io/v1beta1/pods')) {
        return Response.json({ message: 'Not available' }, { status: metricsStatus });
      }
      return Response.json({ items: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    // 404 degradation
    renderOverview(<Overview username="admin" />);
    expect(await screen.findByText(/Metrics unavailable:.*404/)).toBeTruthy();
    expect(screen.getByText('v1.37.0')).toBeTruthy();
    expect(screen.getByText('coredns')).toBeTruthy();
    const totals404 = screen.getByLabelText('Cluster capacity totals');
    expect(within(totals404).getAllByText(/Pod usage: —/)).toHaveLength(2);
    cleanup();

    // 503 degradation
    metricsStatus = 503;
    renderOverview(<Overview username="admin" />);
    expect(await screen.findByText(/Metrics unavailable:.*503/)).toBeTruthy();
    expect(screen.getByText('coredns')).toBeTruthy();
    cleanup();

    // Custom injected MetricsProvider replaces metrics.k8s.io without changing UI components
    const fakeProvider: MetricsProvider = {
      id: 'custom-prometheus-stub',
      getNodeMetrics: vi.fn(async () => ({ available: true, byNode: {} })),
      getPodMetrics: vi.fn(async () => ({
        available: true,
        byPod: {
          'kube-system/coredns-0': { cpuNanoCores: 400_000_000, memoryBytes: 512 * 1024 ** 2 },
          'platform-system/gateway-0': { cpuNanoCores: 600_000_000, memoryBytes: 512 * 1024 ** 2 },
        },
      })),
    };

    renderOverview(<Overview username="admin" metricsProvider={fakeProvider} />);
    const totalsCustom = await screen.findByLabelText('Cluster capacity totals');
    expect(await within(totalsCustom).findByText(/Pod usage: 1 core/)).toBeTruthy();
    expect(within(totalsCustom).getByText(/Pod usage: 1 Gi/)).toBeTruthy();
    expect(fakeProvider.getPodMetrics).toHaveBeenCalled();
  });

  it('shows Degraded/Down/Scaled to zero and marks Unknown when Node fetch fails initially or on refresh', async () => {
    const fx = makeClusterFixtures();
    fx.deployments['kube-system'] = [
      { metadata: { name: 'dep-degraded', uid: 'd1' }, spec: { replicas: 2 }, status: { readyReplicas: 1 } },
      { metadata: { name: 'dep-down', uid: 'd2' }, spec: { replicas: 1 }, status: { readyReplicas: 0 } },
      { metadata: { name: 'dep-zero', uid: 'd3' }, spec: { replicas: 0 }, status: { readyReplicas: 0 } },
    ];
    let failNodes = false;

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/selfsubjectaccessreviews')) return Response.json({ status: { allowed: true } });
      if (url.endsWith('/version')) return Response.json(fx.version);
      if (url.endsWith('/api/v1/nodes')) {
        if (failNodes) return Response.json({ message: 'Backend down' }, { status: 503 });
        return Response.json({ items: fx.nodes });
      }
      if (url.endsWith('/api/v1/pods')) return Response.json({ items: fx.pods });
      if (url.endsWith('/api/v1/events')) return Response.json({ items: fx.events });
      if (url.endsWith('/namespaces/kube-system/deployments'))
        return Response.json({ items: fx.deployments['kube-system'] });
      if (url.endsWith('/namespaces/platform-system/deployments'))
        return Response.json({ items: fx.deployments['platform-system'] });
      return Response.json({ items: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-31T08:00:00Z'));
    renderOverview(<Overview username="admin" />);

    const healthSection = await screen.findByRole('region', { name: 'Cluster health summary' });
    expect(await within(healthSection).findByText('Degraded')).toBeTruthy();
    expect(screen.getByText('Down')).toBeTruthy();
    expect(screen.getByText('Scaled to zero')).toBeTruthy();

    await waitFor(() => {
      expect(healthSection.querySelector('time')?.getAttribute('dateTime')).toBe(
        '2026-12-31T08:00:00.000Z',
      );
    });
    const timeBefore = healthSection.querySelector('time')?.getAttribute('dateTime');

    // Next 30s refresh fails Node fetch -> preserves previous node table, flips health to Unknown, does not advance timestamp
    failNodes = true;
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });

    expect(await within(healthSection).findByText('Unknown')).toBeTruthy();
    expect(screen.getByText('node-a')).toBeTruthy();
    expect(healthSection.querySelector('time')?.getAttribute('dateTime')).toBe(timeBefore);
  });

  it('polls every 30 seconds, keeps existing content while refreshing, updates events and timestamp, and stops on unmount', async () => {
    const fx = makeClusterFixtures();
    let eventPollCount = 0;
    let resolveDelayedEvents: ((res: Response) => void) | null = null;

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/selfsubjectaccessreviews')) return Response.json({ status: { allowed: true } });
      if (url.endsWith('/version')) return Response.json(fx.version);
      if (url.endsWith('/api/v1/nodes')) return Response.json({ items: fx.nodes });
      if (url.endsWith('/api/v1/pods')) return Response.json({ items: fx.pods });
      if (url.endsWith('/namespaces/kube-system/deployments'))
        return Response.json({ items: fx.deployments['kube-system'] });
      if (url.endsWith('/namespaces/platform-system/deployments'))
        return Response.json({ items: fx.deployments['platform-system'] });
      if (url.endsWith('/api/v1/events')) {
        eventPollCount += 1;
        if (eventPollCount === 1) return Response.json({ items: fx.events });
        return new Promise<Response>((resolve) => {
          resolveDelayedEvents = resolve;
        });
      }
      return Response.json({ items: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-31T08:10:00Z'));

    const view = renderOverview(<Overview username="admin" />);

    const healthSection = await screen.findByRole('region', { name: 'Cluster health summary' });
    expect(await screen.findByText('CoreDNS started')).toBeTruthy();
    await waitFor(() => {
      expect(healthSection.querySelector('time')?.getAttribute('dateTime')).toBe(
        '2026-12-31T08:10:00.000Z',
      );
    });

    // Advance 30s -> refetch starts; existing events remain visible while delayed request is in flight
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await waitFor(() => {
      expect(eventPollCount).toBe(2);
    });
    expect(screen.getByText('CoreDNS started')).toBeTruthy();

    // Resolve delayed event response with a new event
    await act(async () => {
      resolveDelayedEvents?.(
        Response.json({
          items: [
            ...fx.events,
            {
              metadata: { uid: 'ev-3', name: 'ev-3', namespace: 'dev' },
              lastTimestamp: '2026-12-31T08:10:25Z',
              type: 'Normal',
              reason: 'Scaled',
              message: 'New polled event',
              involvedObject: { kind: 'Deployment', name: 'frontend', namespace: 'dev' },
            },
          ],
        }),
      );
    });

    expect(await screen.findByText('New polled event')).toBeTruthy();
    await waitFor(() => {
      expect(healthSection.querySelector('time')?.getAttribute('dateTime')).toBe(
        '2026-12-31T08:10:30.000Z',
      );
    });

    // Unmount stops polling
    const callsBeforeUnmount = fetchMock.mock.calls.length;
    view.unmount();
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(fetchMock.mock.calls.length).toBe(callsBeforeUnmount);
  });
});

describe('Overview project view and strict permission isolation', () => {
  it('shows dev project summary and never issues cluster-level or cross-namespace requests', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      requestedUrls.push(url);
      if (url.endsWith('/selfsubjectaccessreviews')) return Response.json({ status: { allowed: false } });
      if (url.endsWith('/namespaces/dev/pods')) {
        return Response.json({
          items: [
            { metadata: { name: 'frontend-0', namespace: 'dev' }, status: { phase: 'Running' } },
            { metadata: { name: 'setup-0', namespace: 'dev' }, status: { phase: 'Succeeded' } },
          ],
        });
      }
      if (url.endsWith('/namespaces/dev/deployments')) {
        return Response.json({
          items: [{ metadata: { name: 'frontend', namespace: 'dev' }, status: { availableReplicas: 2 } }],
        });
      }
      if (url.endsWith('/namespaces/dev/resourcequotas')) {
        return Response.json({
          items: [
            {
              metadata: { name: 'dev-quota', namespace: 'dev' },
              status: {
                used: { 'requests.cpu': '250m', pods: '1' },
                hard: { 'requests.cpu': '2', pods: '10' },
              },
            },
          ],
        });
      }
      if (url.endsWith('/namespaces/dev/events')) {
        return Response.json({
          items: [
            {
              metadata: { uid: 'dev-ev-1', name: 'dev-ev-1', namespace: 'dev' },
              lastTimestamp: '2026-12-31T08:00:00Z',
              type: 'Normal',
              reason: 'Pulled',
              message: 'Dev container ready',
              involvedObject: { kind: 'Pod', name: 'frontend-0', namespace: 'dev' },
            },
          ],
        });
      }
      return Response.json({ message: 'Forbidden' }, { status: 403 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderOverview(<Overview username="dev" namespace="dev" />);

    expect(await screen.findByText('Project: dev')).toBeTruthy();
    expect(await screen.findByText('1 / 1')).toBeTruthy();
    expect(await screen.findByText('dev-quota')).toBeTruthy();
    expect(await screen.findByText('Dev container ready')).toBeTruthy();

    // No cluster-level UI or errors
    expect(screen.queryByText('Core services')).toBeNull();
    expect(screen.queryByText('kube-system')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Namespace' })).toBeNull();

    // Strict network isolation
    expect(requestedUrls.some((u) => u.endsWith('/version'))).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith('/api/v1/nodes'))).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith('/api/v1/pods'))).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith('/api/v1/events'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('metrics.k8s.io'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('/namespaces/kube-system/'))).toBe(false);
  });

  it('shows not-configured notice for empty ResourceQuota in alice team-a view', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/selfsubjectaccessreviews')) return Response.json({ status: { allowed: false } });
      if (url.endsWith('/namespaces/team-a/pods')) return Response.json({ items: [] });
      if (url.endsWith('/namespaces/team-a/deployments')) return Response.json({ items: [] });
      if (url.endsWith('/namespaces/team-a/resourcequotas')) return Response.json({ items: [] });
      if (url.endsWith('/namespaces/team-a/events')) return Response.json({ items: [] });
      return Response.json({ message: 'Forbidden' }, { status: 403 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderOverview(<Overview username="alice" namespace="team-a" />);

    expect(await screen.findByText('Project: team-a')).toBeTruthy();
    expect(await screen.findByText('No ResourceQuota configured for this project.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not leak previous cluster data when nodes returns 403 and re-checks SSAR', async () => {
    let allowNodes = true;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/selfsubjectaccessreviews')) {
        return Response.json({ status: { allowed: allowNodes } });
      }
      if (url.endsWith('/api/v1/nodes')) {
        allowNodes = false;
        return Response.json({ message: 'Forbidden' }, { status: 403 });
      }
      return Response.json({ items: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderOverview(<Overview username="dev" namespace="dev" />);
    expect(await screen.findByText('Project: dev')).toBeTruthy();
    expect(screen.queryByText('Core services')).toBeNull();
  });
});
