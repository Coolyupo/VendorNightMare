// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createK8sMetricsProvider } from './metrics';
import {
  formatCpu,
  formatMemory,
  formatPercent,
  parseCpuNanoCores,
  parseMemoryBytes,
  parsePodCount,
} from './quantity';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('quantity parsing and formatting', () => {
  it('parses CPU decimal, sub-unit, scientific, and binary quantities accurately', () => {
    expect(parseCpuNanoCores('0')).toBe(0);
    expect(parseCpuNanoCores('2')).toBe(2_000_000_000);
    expect(parseCpuNanoCores('1.5')).toBe(1_500_000_000);
    expect(parseCpuNanoCores('250m')).toBe(250_000_000);
    expect(parseCpuNanoCores('500u')).toBe(500_000);
    expect(parseCpuNanoCores('123456n')).toBe(123_456);
    expect(parseCpuNanoCores('5e-1')).toBe(500_000_000);
    expect(parseCpuNanoCores('1k')).toBe(1_000_000_000_000);
    expect(parseCpuNanoCores('-100m')).toBeNull();
    expect(parseCpuNanoCores('invalid')).toBeNull();
    expect(parseCpuNanoCores('')).toBeNull();
  });

  it('parses memory binary and decimal suffixes without floating point drift', () => {
    expect(parseMemoryBytes('0')).toBe(0);
    expect(parseMemoryBytes('1024')).toBe(1024);
    expect(parseMemoryBytes('1Ki')).toBe(1024);
    expect(parseMemoryBytes('128Mi')).toBe(128 * 1024 * 1024);
    expect(parseMemoryBytes('4Gi')).toBe(4 * 1024 ** 3);
    expect(parseMemoryBytes('1.5Gi')).toBe(1.5 * 1024 ** 3);
    expect(parseMemoryBytes('500M')).toBe(500_000_000);
    expect(parseMemoryBytes('2e6')).toBe(2_000_000);
    expect(parseMemoryBytes('100k')).toBe(100_000);
    expect(parseMemoryBytes('-1Mi')).toBeNull();
    expect(parseMemoryBytes('nope')).toBeNull();
  });

  it('parses pod counts and formats CPU, memory, and percentages', () => {
    expect(parsePodCount('110')).toBe(110);
    expect(parsePodCount('1k')).toBe(1000);
    expect(formatCpu(0)).toBe('0m');
    expect(formatCpu(250_000_000)).toBe('250m');
    expect(formatCpu(1_000_000_000)).toBe('1 core');
    expect(formatCpu(6_000_000_000)).toBe('6 cores');
    expect(formatCpu(null)).toBe('—');
    expect(formatMemory(0)).toBe('0 B');
    expect(formatMemory(384 * 1024 * 1024)).toBe('384 Mi');
    expect(formatMemory(12 * 1024 ** 3)).toBe('12 Gi');
    expect(formatMemory(null)).toBe('—');
    expect(formatPercent(1, 4)).toBe('25%');
    expect(formatPercent(1, 6)).toBe('16.7%');
    expect(formatPercent(1, 0)).toBe('—');
  });
});

describe('k8sMetricsProvider', () => {
  it('fetches and parses node metrics from metrics.k8s.io/v1beta1/nodes', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        items: [
          { metadata: { name: 'node-a' }, usage: { cpu: '250000000n', memory: '512Mi' } },
          { metadata: { name: 'node-b' }, usage: { cpu: '1500m', memory: '2Gi' } },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = createK8sMetricsProvider();
    const snap = await provider.getNodeMetrics();

    expect(provider.id).toBe('metrics.k8s.io');
    expect(fetchMock).toHaveBeenCalledWith(
      '/k8s/clusters/local/apis/metrics.k8s.io/v1beta1/nodes',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(snap).toEqual({
      available: true,
      byNode: {
        'node-a': { cpuNanoCores: 250_000_000, memoryBytes: 512 * 1024 ** 2 },
        'node-b': { cpuNanoCores: 1_500_000_000, memoryBytes: 2 * 1024 ** 3 },
      },
    });
  });

  it('aggregates container usage per pod for cluster and namespace scopes', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/namespaces/dev/pods')) {
        return Response.json({
          items: [
            {
              metadata: { name: 'api-0', namespace: 'dev' },
              containers: [
                { name: 'app', usage: { cpu: '100m', memory: '128Mi' } },
                { name: 'proxy', usage: { cpu: '50000000n', memory: '64Mi' } },
              ],
            },
          ],
        });
      }
      return Response.json({
        items: [
          {
            metadata: { name: 'web-0', namespace: 'team-a' },
            containers: [{ name: 'web', usage: { cpu: '200m', memory: '256Mi' } }],
          },
        ],
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const provider = createK8sMetricsProvider();
    const clusterSnap = await provider.getPodMetrics();
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/k8s/clusters/local/apis/metrics.k8s.io/v1beta1/pods',
      expect.any(Object),
    );
    expect(clusterSnap.available).toBe(true);
    expect(clusterSnap.byPod['team-a/web-0']).toEqual({
      cpuNanoCores: 200_000_000,
      memoryBytes: 256 * 1024 ** 2,
    });

    const nsSnap = await provider.getPodMetrics('dev');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/k8s/clusters/local/apis/metrics.k8s.io/v1beta1/namespaces/dev/pods',
      expect.any(Object),
    );
    expect(nsSnap.byPod['dev/api-0']).toEqual({
      cpuNanoCores: 150_000_000,
      memoryBytes: 192 * 1024 ** 2,
    });
  });

  it('degrades gracefully on 404, 503, and 403 without throwing', async () => {
    for (const status of [404, 503, 403]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({ message: `HTTP ${status}` }, { status }),
        ),
      );
      const provider = createK8sMetricsProvider();
      const podSnap = await provider.getPodMetrics();
      const nodeSnap = await provider.getNodeMetrics();
      expect(podSnap.available).toBe(false);
      expect(podSnap.byPod).toEqual({});
      expect(podSnap.reason).toContain(String(status));
      expect(nodeSnap.available).toBe(false);
      expect(nodeSnap.byNode).toEqual({});
      expect(nodeSnap.reason).toContain(String(status));
    }
  });

  it('propagates request cancellation instead of returning an unavailable snapshot', async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        expect(init?.signal).toBe(controller.signal);
        throw new DOMException('Aborted', 'AbortError');
      }),
    );
    controller.abort();

    const provider = createK8sMetricsProvider();
    await expect(provider.getPodMetrics(undefined, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    await expect(provider.getNodeMetrics(controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});
