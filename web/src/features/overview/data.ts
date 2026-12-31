import { api, segment } from '../../api/client';
import type { PodMetricsSnapshot } from '../../api/metrics';
import { parseCpuNanoCores, parseMemoryBytes, parsePodCount } from '../../api/quantity';
import type { K8sEvent } from '../../components/EventsPanel';

export const CORE_NAMESPACES = ['kube-system', 'platform-system'] as const;
export type CoreNamespace = (typeof CORE_NAMESPACES)[number];

export const CONTROL_PLANE_COMPONENTS = [
  'kube-apiserver',
  'etcd',
  'kube-controller-manager',
  'kube-scheduler',
] as const;

export interface K8sOwnerReference {
  kind?: string;
  name?: string;
  uid?: string;
  controller?: boolean;
}

export interface K8sObjectMeta {
  name?: string;
  namespace?: string;
  uid?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  ownerReferences?: K8sOwnerReference[];
  creationTimestamp?: string;
}

export interface K8sCondition {
  type?: string;
  status?: string;
  reason?: string;
  message?: string;
}

export interface K8sNode {
  metadata?: K8sObjectMeta;
  status?: {
    conditions?: K8sCondition[];
    allocatable?: Record<string, string>;
  };
}

export interface K8sContainer {
  name?: string;
  restartPolicy?: string;
  resources?: {
    requests?: Record<string, string>;
    limits?: Record<string, string>;
  };
}

export interface K8sContainerStatus {
  name?: string;
  ready?: boolean;
  restartCount?: number;
}

export interface K8sPod {
  metadata?: K8sObjectMeta;
  spec?: {
    nodeName?: string;
    containers?: K8sContainer[];
    initContainers?: K8sContainer[];
    overhead?: Record<string, string>;
    resources?: {
      requests?: Record<string, string>;
      limits?: Record<string, string>;
    };
  };
  status?: {
    phase?: string;
    conditions?: K8sCondition[];
    containerStatuses?: K8sContainerStatus[];
    initContainerStatuses?: K8sContainerStatus[];
  };
}

export interface K8sDeployment {
  metadata?: K8sObjectMeta;
  spec?: {
    replicas?: number;
  };
  status?: {
    readyReplicas?: number;
    availableReplicas?: number;
    updatedReplicas?: number;
  };
}

export interface K8sStatefulSet {
  metadata?: K8sObjectMeta;
  spec?: {
    replicas?: number;
  };
  status?: {
    readyReplicas?: number;
  };
}

export interface K8sDaemonSet {
  metadata?: K8sObjectMeta;
  status?: {
    desiredNumberScheduled?: number;
    numberReady?: number;
  };
}

export interface K8sReplicaSet {
  metadata?: K8sObjectMeta;
}

export interface K8sResourceQuota {
  metadata?: K8sObjectMeta;
  status?: {
    hard?: Record<string, string>;
    used?: Record<string, string>;
  };
}

export interface CoreNamespaceWorkloads {
  deployments: K8sDeployment[];
  statefulSets: K8sStatefulSet[];
  daemonSets: K8sDaemonSet[];
  replicaSets: K8sReplicaSet[];
}

export type CoreServiceKind = 'Deployment' | 'StatefulSet' | 'DaemonSet' | 'Static Pod';
export type CoreServiceStatus = 'Healthy' | 'Degraded' | 'Down' | 'Scaled to zero';
export type ClusterHealthStatus = 'Healthy' | 'Degraded' | 'Unknown';

export interface CoreServiceEntry {
  id: string;
  namespace: CoreNamespace;
  name: string;
  kind: CoreServiceKind;
  ready: number;
  desired: number;
  restarts: number;
  status: CoreServiceStatus;
}

export interface ResourceCapacityNode {
  name: string;
  ready: boolean;
  allocatableCpuNanoCores: number | null;
  allocatableMemoryBytes: number | null;
  allocatablePods: number | null;
  requestedCpuNanoCores: number;
  requestedMemoryBytes: number;
  activePods: number;
  cpuRequestPercent: number | null;
  memoryRequestPercent: number | null;
  podsPercent: number | null;
  usageCpuNanoCores: number | null;
  usageMemoryBytes: number | null;
  observedPods: number;
  partialUsage: boolean;
}

export interface ClusterCapacitySummary {
  nodes: ResourceCapacityNode[];
  totals: {
    allocatableCpuNanoCores: number | null;
    allocatableMemoryBytes: number | null;
    allocatablePods: number | null;
    requestedCpuNanoCores: number;
    requestedMemoryBytes: number;
    activePods: number;
    cpuRequestPercent: number | null;
    memoryRequestPercent: number | null;
    podsPercent: number | null;
    usageCpuNanoCores: number | null;
    usageMemoryBytes: number | null;
    observedPods: number;
    partialUsage: boolean;
  };
  metricsAvailable: boolean;
  metricsReason?: string;
}

export interface ProjectQuotaRow {
  resource: string;
  used: string;
  hard: string;
  percent: number | null;
}

export interface ProjectQuotaSummary {
  name: string;
  rows: ProjectQuotaRow[];
}

export interface ProjectSummary {
  totalPods: number;
  podPhases: Array<{ phase: string; count: number }>;
  totalDeployments: number;
  availableDeployments: number;
  quotas: ProjectQuotaSummary[];
}

export async function checkNodeListAccess(signal?: AbortSignal): Promise<boolean> {
  const res = (await api(
    '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews',
    'POST',
    {
      apiVersion: 'authorization.k8s.io/v1',
      kind: 'SelfSubjectAccessReview',
      spec: {
        resourceAttributes: {
          verb: 'list',
          group: '',
          resource: 'nodes',
        },
      },
    },
    {},
    signal,
  )) as { status?: { allowed?: boolean } };
  return res?.status?.allowed === true;
}

export async function fetchClusterVersion(signal?: AbortSignal): Promise<string | null> {
  const res = (await api('/version', 'GET', undefined, {}, signal)) as { gitVersion?: string };
  return typeof res?.gitVersion === 'string' && res.gitVersion.trim() ? res.gitVersion.trim() : null;
}

export async function fetchNodes(signal?: AbortSignal): Promise<K8sNode[]> {
  const res = (await api('/api/v1/nodes', 'GET', undefined, {}, signal)) as { items?: K8sNode[] };
  return Array.isArray(res?.items) ? res.items : [];
}

export async function fetchAllPods(signal?: AbortSignal): Promise<K8sPod[]> {
  const res = (await api('/api/v1/pods', 'GET', undefined, {}, signal)) as { items?: K8sPod[] };
  return Array.isArray(res?.items) ? res.items : [];
}

export async function fetchClusterEvents(signal?: AbortSignal): Promise<K8sEvent[]> {
  const res = (await api('/api/v1/events', 'GET', undefined, {}, signal)) as { items?: K8sEvent[] };
  return Array.isArray(res?.items) ? res.items : [];
}

export async function fetchCoreWorkloads(
  signal?: AbortSignal,
): Promise<Record<CoreNamespace, CoreNamespaceWorkloads>> {
  const entries = await Promise.all(
    CORE_NAMESPACES.map(async (ns) => {
      const encoded = segment(ns);
      const [deployments, statefulSets, daemonSets, replicaSets] = await Promise.all([
        api(`/apis/apps/v1/namespaces/${encoded}/deployments`, 'GET', undefined, {}, signal) as Promise<{
          items?: K8sDeployment[];
        }>,
        api(`/apis/apps/v1/namespaces/${encoded}/statefulsets`, 'GET', undefined, {}, signal) as Promise<{
          items?: K8sStatefulSet[];
        }>,
        api(`/apis/apps/v1/namespaces/${encoded}/daemonsets`, 'GET', undefined, {}, signal) as Promise<{
          items?: K8sDaemonSet[];
        }>,
        api(`/apis/apps/v1/namespaces/${encoded}/replicasets`, 'GET', undefined, {}, signal) as Promise<{
          items?: K8sReplicaSet[];
        }>,
      ]);
      return [
        ns,
        {
          deployments: Array.isArray(deployments?.items) ? deployments.items : [],
          statefulSets: Array.isArray(statefulSets?.items) ? statefulSets.items : [],
          daemonSets: Array.isArray(daemonSets?.items) ? daemonSets.items : [],
          replicaSets: Array.isArray(replicaSets?.items) ? replicaSets.items : [],
        },
      ] as const;
    }),
  );

  return {
    'kube-system': entries[0][1],
    'platform-system': entries[1][1],
  };
}

export async function fetchProjectPods(namespace: string, signal?: AbortSignal): Promise<K8sPod[]> {
  const res = (await api(
    `/api/v1/namespaces/${segment(namespace)}/pods`,
    'GET',
    undefined,
    {},
    signal,
  )) as { items?: K8sPod[] };
  return Array.isArray(res?.items) ? res.items : [];
}

export async function fetchProjectDeployments(
  namespace: string,
  signal?: AbortSignal,
): Promise<K8sDeployment[]> {
  const res = (await api(
    `/apis/apps/v1/namespaces/${segment(namespace)}/deployments`,
    'GET',
    undefined,
    {},
    signal,
  )) as { items?: K8sDeployment[] };
  return Array.isArray(res?.items) ? res.items : [];
}

export async function fetchProjectQuotas(
  namespace: string,
  signal?: AbortSignal,
): Promise<K8sResourceQuota[]> {
  const res = (await api(
    `/api/v1/namespaces/${segment(namespace)}/resourcequotas`,
    'GET',
    undefined,
    {},
    signal,
  )) as { items?: K8sResourceQuota[] };
  return Array.isArray(res?.items) ? res.items : [];
}

export async function fetchProjectEvents(
  namespace: string,
  signal?: AbortSignal,
): Promise<K8sEvent[]> {
  const res = (await api(
    `/api/v1/namespaces/${segment(namespace)}/events`,
    'GET',
    undefined,
    {},
    signal,
  )) as { items?: K8sEvent[] };
  return Array.isArray(res?.items) ? res.items : [];
}

export function isNodeReady(node: K8sNode): boolean {
  return Boolean(node.status?.conditions?.some((c) => c.type === 'Ready' && c.status === 'True'));
}

export function isPodTerminated(pod: K8sPod): boolean {
  const phase = pod.status?.phase;
  return phase === 'Succeeded' || phase === 'Failed';
}

export function isPodReady(pod: K8sPod): boolean {
  return Boolean(pod.status?.conditions?.some((c) => c.type === 'Ready' && c.status === 'True'));
}

export function getPodRestarts(pod: K8sPod): number {
  let total = 0;
  for (const status of pod.status?.containerStatuses ?? []) {
    if (typeof status.restartCount === 'number' && Number.isFinite(status.restartCount)) {
      total += Math.max(0, status.restartCount);
    }
  }
  for (const status of pod.status?.initContainerStatuses ?? []) {
    if (typeof status.restartCount === 'number' && Number.isFinite(status.restartCount)) {
      total += Math.max(0, status.restartCount);
    }
  }
  return total;
}

export function isControlPlaneStaticPod(pod: K8sPod): boolean {
  if (pod.metadata?.namespace !== 'kube-system') return false;
  if (!pod.metadata?.annotations?.['kubernetes.io/config.mirror']) return false;
  const name = pod.metadata?.name ?? '';
  const component = pod.metadata?.labels?.component ?? '';
  return CONTROL_PLANE_COMPONENTS.some(
    (comp) => component === comp || name === comp || name.startsWith(`${comp}-`),
  );
}

export function computeServiceStatus(ready: number, desired: number): CoreServiceStatus {
  if (desired <= 0) return 'Scaled to zero';
  if (ready >= desired) return 'Healthy';
  if (ready > 0) return 'Degraded';
  return 'Down';
}

export function computeCoreServices(
  workloadsByNs: Record<CoreNamespace, CoreNamespaceWorkloads>,
  allPods: K8sPod[],
): Record<CoreNamespace, CoreServiceEntry[]> {
  const result: Record<CoreNamespace, CoreServiceEntry[]> = {
    'kube-system': [],
    'platform-system': [],
  };

  for (const ns of CORE_NAMESPACES) {
    const workloads = workloadsByNs[ns];
    const nsPods = allPods.filter((p) => p.metadata?.namespace === ns);

    const rsToDeployUid = new Map<string, string>();
    for (const rs of workloads.replicaSets) {
      const rsUid = rs.metadata?.uid;
      const owner = rs.metadata?.ownerReferences?.find(
        (ref) => ref.controller === true && ref.kind === 'Deployment' && ref.uid,
      );
      if (rsUid && owner?.uid) {
        rsToDeployUid.set(rsUid, owner.uid);
      }
    }

    const restartsByOwnerUid = new Map<string, number>();
    for (const pod of nsPods) {
      const owner = pod.metadata?.ownerReferences?.find((ref) => ref.controller === true && ref.uid);
      if (!owner?.uid) continue;
      const restarts = getPodRestarts(pod);
      if (owner.kind === 'ReplicaSet') {
        const deployUid = rsToDeployUid.get(owner.uid);
        if (deployUid) {
          restartsByOwnerUid.set(deployUid, (restartsByOwnerUid.get(deployUid) ?? 0) + restarts);
        }
      } else if (owner.kind === 'StatefulSet' || owner.kind === 'DaemonSet') {
        restartsByOwnerUid.set(owner.uid, (restartsByOwnerUid.get(owner.uid) ?? 0) + restarts);
      }
    }

    const entries: CoreServiceEntry[] = [];

    for (const deploy of workloads.deployments) {
      const name = deploy.metadata?.name ?? 'unknown';
      const uid = deploy.metadata?.uid;
      const desired = deploy.spec?.replicas ?? 1;
      const ready = deploy.status?.readyReplicas ?? 0;
      entries.push({
        id: `${ns}/Deployment/${uid ?? name}`,
        namespace: ns,
        name,
        kind: 'Deployment',
        ready,
        desired,
        restarts: uid ? (restartsByOwnerUid.get(uid) ?? 0) : 0,
        status: computeServiceStatus(ready, desired),
      });
    }

    for (const sts of workloads.statefulSets) {
      const name = sts.metadata?.name ?? 'unknown';
      const uid = sts.metadata?.uid;
      const desired = sts.spec?.replicas ?? 1;
      const ready = sts.status?.readyReplicas ?? 0;
      entries.push({
        id: `${ns}/StatefulSet/${uid ?? name}`,
        namespace: ns,
        name,
        kind: 'StatefulSet',
        ready,
        desired,
        restarts: uid ? (restartsByOwnerUid.get(uid) ?? 0) : 0,
        status: computeServiceStatus(ready, desired),
      });
    }

    for (const ds of workloads.daemonSets) {
      const name = ds.metadata?.name ?? 'unknown';
      const uid = ds.metadata?.uid;
      const desired = ds.status?.desiredNumberScheduled ?? 0;
      const ready = ds.status?.numberReady ?? 0;
      entries.push({
        id: `${ns}/DaemonSet/${uid ?? name}`,
        namespace: ns,
        name,
        kind: 'DaemonSet',
        ready,
        desired,
        restarts: uid ? (restartsByOwnerUid.get(uid) ?? 0) : 0,
        status: computeServiceStatus(ready, desired),
      });
    }

    if (ns === 'kube-system') {
      const staticPods = nsPods
        .filter(isControlPlaneStaticPod)
        .sort((a, b) => (a.metadata?.name ?? '').localeCompare(b.metadata?.name ?? ''));
      for (const pod of staticPods) {
        const name = pod.metadata?.name ?? 'unknown';
        const ready = isPodReady(pod) ? 1 : 0;
        entries.push({
          id: `${ns}/StaticPod/${pod.metadata?.uid ?? name}`,
          namespace: ns,
          name,
          kind: 'Static Pod',
          ready,
          desired: 1,
          restarts: getPodRestarts(pod),
          status: computeServiceStatus(ready, 1),
        });
      }
    }

    entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind.localeCompare(b.kind);
      return a.name.localeCompare(b.name);
    });
    result[ns] = entries;
  }

  return result;
}

export function computeClusterHealth(params: {
  nodes: K8sNode[];
  coreServices: Record<CoreNamespace, CoreServiceEntry[]>;
  healthDataComplete: boolean;
}): ClusterHealthStatus {
  if (!params.healthDataComplete) return 'Unknown';
  if (params.nodes.length === 0) return 'Degraded';
  if (!params.nodes.every(isNodeReady)) return 'Degraded';
  for (const ns of CORE_NAMESPACES) {
    for (const svc of params.coreServices[ns]) {
      if (svc.status !== 'Scaled to zero' && svc.status !== 'Healthy') {
        return 'Degraded';
      }
    }
  }
  return 'Healthy';
}

function effectiveResourceRequest(
  pod: K8sPod,
  resource: 'cpu' | 'memory',
  parse: (value: string | number | null | undefined) => number | null,
): number {
  let regularSum = 0;
  for (const container of pod.spec?.containers ?? []) {
    regularSum += parse(container.resources?.requests?.[resource]) ?? 0;
  }

  let sidecarSum = 0;
  let maxInitPeak = 0;
  for (const initContainer of pod.spec?.initContainers ?? []) {
    const req = parse(initContainer.resources?.requests?.[resource]) ?? 0;
    if (initContainer.restartPolicy === 'Always') {
      sidecarSum += req;
      maxInitPeak = Math.max(maxInitPeak, sidecarSum);
    } else {
      maxInitPeak = Math.max(maxInitPeak, sidecarSum + req);
    }
  }

  let effective = Math.max(regularSum + sidecarSum, maxInitPeak);

  const podLevel = parse(pod.spec?.resources?.requests?.[resource]);
  if (podLevel !== null) {
    effective = Math.max(effective, podLevel);
  }

  const overhead = parse(pod.spec?.overhead?.[resource]) ?? 0;
  return effective + overhead;
}

export function computePodEffectiveRequests(pod: K8sPod): {
  cpuNanoCores: number;
  memoryBytes: number;
} {
  return {
    cpuNanoCores: effectiveResourceRequest(pod, 'cpu', parseCpuNanoCores),
    memoryBytes: effectiveResourceRequest(pod, 'memory', parseMemoryBytes),
  };
}

function ratioPercent(numerator: number, denominator: number | null): number | null {
  if (denominator === null || denominator <= 0) return null;
  return (numerator / denominator) * 100;
}

export function computeClusterCapacity(
  nodes: K8sNode[],
  pods: K8sPod[],
  podMetrics: PodMetricsSnapshot,
): ClusterCapacitySummary {
  const activePodsByNode = new Map<string, K8sPod[]>();
  for (const pod of pods) {
    if (isPodTerminated(pod)) continue;
    const nodeName = pod.spec?.nodeName;
    if (!nodeName) continue;
    const bucket = activePodsByNode.get(nodeName);
    if (bucket) {
      bucket.push(pod);
    } else {
      activePodsByNode.set(nodeName, [pod]);
    }
  }

  let totalAllocCpu = 0;
  let allNodesHaveCpu = nodes.length > 0;
  let totalAllocMem = 0;
  let allNodesHaveMem = nodes.length > 0;
  let totalAllocPods = 0;
  let allNodesHavePods = nodes.length > 0;

  let totalReqCpu = 0;
  let totalReqMem = 0;
  let totalActivePods = 0;
  let totalUsageCpu = 0;
  let totalUsageMem = 0;
  let totalObservedPods = 0;

  const nodeRows: ResourceCapacityNode[] = nodes.map((node) => {
    const name = node.metadata?.name ?? 'unknown';
    const allocCpu = parseCpuNanoCores(node.status?.allocatable?.cpu);
    const allocMem = parseMemoryBytes(node.status?.allocatable?.memory);
    const allocPods = parsePodCount(node.status?.allocatable?.pods);

    if (allocCpu !== null) totalAllocCpu += allocCpu;
    else allNodesHaveCpu = false;

    if (allocMem !== null) totalAllocMem += allocMem;
    else allNodesHaveMem = false;

    if (allocPods !== null) totalAllocPods += allocPods;
    else allNodesHavePods = false;

    const scheduledPods = activePodsByNode.get(name) ?? [];
    let reqCpu = 0;
    let reqMem = 0;
    let usageCpu = 0;
    let usageMem = 0;
    let observedPods = 0;

    for (const pod of scheduledPods) {
      const eff = computePodEffectiveRequests(pod);
      reqCpu += eff.cpuNanoCores;
      reqMem += eff.memoryBytes;

      if (podMetrics.available) {
        const ns = pod.metadata?.namespace;
        const podName = pod.metadata?.name;
        if (ns && podName) {
          const sample = podMetrics.byPod[`${ns}/${podName}`];
          if (sample) {
            observedPods += 1;
            usageCpu += sample.cpuNanoCores;
            usageMem += sample.memoryBytes;
          }
        }
      }
    }

    totalReqCpu += reqCpu;
    totalReqMem += reqMem;
    totalActivePods += scheduledPods.length;
    totalUsageCpu += usageCpu;
    totalUsageMem += usageMem;
    totalObservedPods += observedPods;

    return {
      name,
      ready: isNodeReady(node),
      allocatableCpuNanoCores: allocCpu,
      allocatableMemoryBytes: allocMem,
      allocatablePods: allocPods,
      requestedCpuNanoCores: reqCpu,
      requestedMemoryBytes: reqMem,
      activePods: scheduledPods.length,
      cpuRequestPercent: ratioPercent(reqCpu, allocCpu),
      memoryRequestPercent: ratioPercent(reqMem, allocMem),
      podsPercent: ratioPercent(scheduledPods.length, allocPods),
      usageCpuNanoCores: podMetrics.available && observedPods > 0 ? usageCpu : null,
      usageMemoryBytes: podMetrics.available && observedPods > 0 ? usageMem : null,
      observedPods,
      partialUsage: podMetrics.available && observedPods > 0 && observedPods < scheduledPods.length,
    };
  });

  const finalAllocCpu = allNodesHaveCpu ? totalAllocCpu : null;
  const finalAllocMem = allNodesHaveMem ? totalAllocMem : null;
  const finalAllocPods = allNodesHavePods ? totalAllocPods : null;

  return {
    nodes: nodeRows,
    totals: {
      allocatableCpuNanoCores: finalAllocCpu,
      allocatableMemoryBytes: finalAllocMem,
      allocatablePods: finalAllocPods,
      requestedCpuNanoCores: totalReqCpu,
      requestedMemoryBytes: totalReqMem,
      activePods: totalActivePods,
      cpuRequestPercent: ratioPercent(totalReqCpu, finalAllocCpu),
      memoryRequestPercent: ratioPercent(totalReqMem, finalAllocMem),
      podsPercent: ratioPercent(totalActivePods, finalAllocPods),
      usageCpuNanoCores: podMetrics.available && totalObservedPods > 0 ? totalUsageCpu : null,
      usageMemoryBytes: podMetrics.available && totalObservedPods > 0 ? totalUsageMem : null,
      observedPods: totalObservedPods,
      partialUsage:
        podMetrics.available && totalObservedPods > 0 && totalObservedPods < totalActivePods,
    },
    metricsAvailable: podMetrics.available,
    metricsReason: podMetrics.reason,
  };
}

function parseQuotaQuantity(resource: string, value: string | undefined): number | null {
  if (!value) return null;
  const lower = resource.toLowerCase();
  if (lower.includes('cpu')) return parseCpuNanoCores(value);
  if (lower.includes('memory') || lower.includes('storage')) return parseMemoryBytes(value);
  return parsePodCount(value);
}

export function computeProjectSummary(
  pods: K8sPod[],
  deployments: K8sDeployment[],
  quotas: K8sResourceQuota[],
): ProjectSummary {
  const phaseOrder = ['Running', 'Pending', 'Succeeded', 'Failed'];
  const counts = new Map<string, number>();
  for (const phase of phaseOrder) counts.set(phase, 0);

  for (const pod of pods) {
    const phase = pod.status?.phase?.trim() || 'Unknown';
    counts.set(phase, (counts.get(phase) ?? 0) + 1);
  }

  const podPhases: Array<{ phase: string; count: number }> = [];
  for (const phase of phaseOrder) {
    podPhases.push({ phase, count: counts.get(phase) ?? 0 });
  }
  for (const [phase, count] of counts.entries()) {
    if (!phaseOrder.includes(phase) && count > 0) {
      podPhases.push({ phase, count });
    }
  }

  const availableDeployments = deployments.filter(
    (d) => (d.status?.availableReplicas ?? 0) > 0,
  ).length;

  const quotaSummaries: ProjectQuotaSummary[] = quotas.map((quota) => {
    const name = quota.metadata?.name ?? 'unnamed-quota';
    const hardMap = quota.status?.hard ?? {};
    const usedMap = quota.status?.used ?? {};
    const keys = Array.from(new Set([...Object.keys(hardMap), ...Object.keys(usedMap)])).sort();
    const rows: ProjectQuotaRow[] = keys.map((resource) => {
      const used = usedMap[resource] ?? '0';
      const hard = hardMap[resource] ?? '—';
      const usedVal = parseQuotaQuantity(resource, usedMap[resource]);
      const hardVal = parseQuotaQuantity(resource, hardMap[resource]);
      return {
        resource,
        used,
        hard,
        percent:
          usedVal !== null && hardVal !== null && hardVal > 0 ? (usedVal / hardVal) * 100 : null,
      };
    });
    return { name, rows };
  });

  return {
    totalPods: pods.length,
    podPhases,
    totalDeployments: deployments.length,
    availableDeployments,
    quotas: quotaSummaries,
  };
}
