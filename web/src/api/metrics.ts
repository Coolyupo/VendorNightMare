import { createContext, useContext } from 'react';
import { ApiError, api, segment } from './client';
import { parseCpuNanoCores, parseMemoryBytes } from './quantity';

export interface ResourceUsage {
  cpuNanoCores: number;
  memoryBytes: number;
}

export interface NodeMetricsSnapshot {
  available: boolean;
  reason?: string;
  byNode: Record<string, ResourceUsage>;
}

export interface PodMetricsSnapshot {
  available: boolean;
  reason?: string;
  /** key: `${namespace}/${name}` */
  byPod: Record<string, ResourceUsage>;
}

export interface MetricsProvider {
  readonly id: string;
  getNodeMetrics(signal?: AbortSignal): Promise<NodeMetricsSnapshot>;
  getPodMetrics(namespace?: string, signal?: AbortSignal): Promise<PodMetricsSnapshot>;
}

interface K8sNodeMetricsItem {
  metadata?: { name?: string };
  usage?: { cpu?: string; memory?: string };
}

interface K8sPodMetricsItem {
  metadata?: { name?: string; namespace?: string };
  containers?: Array<{
    name?: string;
    usage?: { cpu?: string; memory?: string };
  }>;
}

function isCancellationError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.message === 'Session changed') return true;
  }
  return false;
}

function unavailableReason(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 404) return 'Metrics API (metrics.k8s.io) is not available (404).';
    if (err.status === 503) return 'Metrics API service is temporarily unavailable (503).';
    if (err.status === 403) return 'Access to metrics API was denied (403).';
    return `Metrics API request failed (${err.status}): ${err.message}`;
  }
  return `Metrics API unavailable: ${err instanceof Error ? err.message : String(err)}`;
}

export function createK8sMetricsProvider(): MetricsProvider {
  return {
    id: 'metrics.k8s.io',
    async getNodeMetrics(signal?: AbortSignal): Promise<NodeMetricsSnapshot> {
      try {
        const res = (await api(
          '/apis/metrics.k8s.io/v1beta1/nodes',
          'GET',
          undefined,
          {},
          signal,
        )) as { items?: K8sNodeMetricsItem[] };
        const byNode: Record<string, ResourceUsage> = {};
        for (const item of res?.items ?? []) {
          const name = item.metadata?.name;
          if (!name) continue;
          const cpu = parseCpuNanoCores(item.usage?.cpu);
          const memory = parseMemoryBytes(item.usage?.memory);
          if (cpu === null && memory === null) continue;
          byNode[name] = {
            cpuNanoCores: cpu ?? 0,
            memoryBytes: memory ?? 0,
          };
        }
        return { available: true, byNode };
      } catch (err) {
        if (isCancellationError(err, signal)) throw err;
        return { available: false, reason: unavailableReason(err), byNode: {} };
      }
    },
    async getPodMetrics(namespace?: string, signal?: AbortSignal): Promise<PodMetricsSnapshot> {
      try {
        const path = namespace
          ? `/apis/metrics.k8s.io/v1beta1/namespaces/${segment(namespace)}/pods`
          : '/apis/metrics.k8s.io/v1beta1/pods';
        const res = (await api(path, 'GET', undefined, {}, signal)) as {
          items?: K8sPodMetricsItem[];
        };
        const byPod: Record<string, ResourceUsage> = {};
        for (const item of res?.items ?? []) {
          const name = item.metadata?.name;
          const ns = item.metadata?.namespace ?? namespace;
          if (!name || !ns) continue;
          let cpuNanoCores = 0;
          let memoryBytes = 0;
          for (const container of item.containers ?? []) {
            cpuNanoCores += parseCpuNanoCores(container.usage?.cpu) ?? 0;
            memoryBytes += parseMemoryBytes(container.usage?.memory) ?? 0;
          }
          byPod[`${ns}/${name}`] = { cpuNanoCores, memoryBytes };
        }
        return { available: true, byPod };
      } catch (err) {
        if (isCancellationError(err, signal)) throw err;
        return { available: false, reason: unavailableReason(err), byPod: {} };
      }
    },
  };
}

export const k8sMetricsProvider: MetricsProvider = createK8sMetricsProvider();

export const MetricsProviderContext = createContext<MetricsProvider>(k8sMetricsProvider);

export function useMetricsProvider(override?: MetricsProvider): MetricsProvider {
  const fromContext = useContext(MetricsProviderContext);
  return override ?? fromContext;
}

const providerKeys = new WeakMap<MetricsProvider, number>();
let nextProviderSeq = 1;

export function providerQueryKey(provider: MetricsProvider): string {
  let seq = providerKeys.get(provider);
  if (!seq) {
    seq = nextProviderSeq++;
    providerKeys.set(provider, seq);
  }
  return `${provider.id}:${seq}`;
}
