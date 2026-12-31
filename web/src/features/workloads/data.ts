import type { Resource } from '../../api/discovery';
import type { PodMetricsSnapshot } from '../../api/metrics';
import { getPodRestarts, isPodTerminated } from '../overview/data';
import type { ComponentType } from 'react';
import type { Access } from '../../rbac/Can';

export type WorkloadScope = { kind: 'cluster'; namespace?: string } | { kind: 'project'; namespace: string };
export interface WorkloadTabProps { scope: WorkloadScope; namespaces: string[] }
export interface WorkloadTab {
  id: string;
  label: string;
  Component: ComponentType<WorkloadTabProps>;
  access?: (scope: WorkloadScope) => Access;
  clusterScoped?: boolean;
}

export interface ObjectMeta {
  name: string;
  namespace?: string;
  uid?: string;
  creationTimestamp?: string;
  deletionTimestamp?: string;
  generation?: number;
  annotations?: Record<string, string>;
  ownerReferences?: { uid: string; controller?: boolean }[];
}
export interface WorkloadObject { metadata: ObjectMeta }
interface ContainerState {
  waiting?: { reason?: string };
  running?: object;
  terminated?: { reason?: string; exitCode?: number };
}
interface ContainerStatus {
  name: string;
  ready?: boolean;
  started?: boolean;
  restartCount?: number;
  state?: ContainerState;
  lastState?: ContainerState;
}
export interface PodObject extends WorkloadObject {
  spec?: { nodeName?: string; containers?: { name: string }[]; initContainers?: { name: string; restartPolicy?: string }[] };
  status?: {
    phase?: string; reason?: string; podIP?: string;
    containerStatuses?: ContainerStatus[]; initContainerStatuses?: ContainerStatus[];
  };
}
interface Condition { type: string; status: string; reason?: string; message?: string }
export interface Deployment extends WorkloadObject {
  spec?: { replicas?: number; paused?: boolean };
  status?: { observedGeneration?: number; readyReplicas?: number; updatedReplicas?: number; availableReplicas?: number; conditions?: Condition[] };
}
export type ReplicaSet = Deployment;

type MetricValue = { type?: string; utilization?: number; averageUtilization?: number; averageValue?: string; value?: string };
type MetricSource = { name?: string; container?: string; metric?: { name: string }; target?: MetricValue; current?: MetricValue };
export interface Metric {
  type: string;
  resource?: MetricSource; containerResource?: MetricSource; pods?: MetricSource; object?: MetricSource; external?: MetricSource;
}
export interface Hpa extends WorkloadObject {
  spec?: { minReplicas?: number; maxReplicas?: number; scaleTargetRef?: { apiVersion?: string; kind: string; name: string }; metrics?: Metric[] };
  status?: { currentReplicas?: number; desiredReplicas?: number; currentMetrics?: Metric[]; conditions?: Condition[] };
}

function resource(group: string, name: string, kind: string, version = 'v1'): Resource {
  return { group, name, kind, version, namespaced: true, verbs: ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete'] };
}
export const deployments = resource('apps', 'deployments', 'Deployment');
export const pods = resource('', 'pods', 'Pod');
export const replicaSets = resource('apps', 'replicasets', 'ReplicaSet');
export const autoscalers = resource('autoscaling', 'horizontalpodautoscalers', 'HorizontalPodAutoscaler', 'v2');

export function objectKey({ metadata }: WorkloadObject) {
  return `${metadata.namespace ?? ''}/${metadata.name}`;
}

export function desiredReplicas(deployment: Deployment) {
  return deployment.spec?.replicas ?? 1;
}
export function deploymentStatus(deployment: Deployment) {
  const desired = desiredReplicas(deployment);
  const { metadata, spec, status } = deployment;
  if (metadata.deletionTimestamp) return 'Terminating';
  if (!desired) return 'Scaled to zero';
  const current = (status?.observedGeneration ?? 0) >= (metadata.generation ?? 0);
  if (current && status?.conditions?.some(c =>
    c.type === 'Progressing' && c.status === 'False' && c.reason === 'ProgressDeadlineExceeded'
      || c.type === 'ReplicaFailure' && c.status === 'True'
  )) return 'Failed';
  if (spec?.paused) return 'Paused';
  return current && status?.updatedReplicas === desired && status.availableReplicas === desired ? 'Available' : 'Progressing';
}

export function describeState(state?: ContainerState) {
  if (state?.waiting) return state.waiting.reason || 'Waiting';
  if (state?.terminated) return state.terminated.reason || `Exit code ${state.terminated.exitCode ?? 'unknown'}`;
  return state?.running ? 'Running' : '—';
}
export function podStatus(pod: PodObject) {
  if (pod.metadata.deletionTimestamp) return 'Terminating';
  const init = pod.spec?.initContainers ?? [];
  for (const [i, container] of init.entries()) {
    const s = pod.status?.initContainerStatuses?.find(status => status.name === container.name);
    if (s?.state?.terminated?.exitCode === 0 || container.restartPolicy === 'Always' && (s?.started || s?.state?.running || s?.ready)) continue;
    const reason = describeState(s?.state);
    return 'Init:' + (reason === '—' || reason === 'Running' ? `${i}/${init.length}` : reason);
  }
  const statuses = pod.status?.containerStatuses ?? [];
  const reason = statuses.find(s => s.state?.waiting?.reason)?.state?.waiting?.reason
    ?? statuses.find(s => s.state?.terminated?.reason && s.state.terminated.exitCode !== 0)?.state?.terminated?.reason
    ?? statuses.find(s => s.state?.terminated?.reason)?.state?.terminated?.reason;
  return reason || pod.status?.reason || pod.status?.phase || 'Unknown';
}
export function podReady(pod: PodObject) {
  const sidecars = (pod.spec?.initContainers ?? []).filter(c => c.restartPolicy === 'Always');
  const ready = (pod.status?.containerStatuses ?? []).filter(c => c.ready).length
    + sidecars.filter(c => pod.status?.initContainerStatuses?.some(s => s.name === c.name && s.ready)).length;
  return `${ready}/${(pod.spec?.containers?.length ?? 0) + sidecars.length}`;
}
export const podRestarts = getPodRestarts;

function childrenByOwner<T extends WorkloadObject>(items: T[]) {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const uid = item.metadata.ownerReferences?.find(ref => ref.controller === true)?.uid;
    if (!uid) continue;
    const key = `${item.metadata.namespace ?? ''}/${uid}`;
    const children = grouped.get(key);
    if (children) children.push(item);
    else grouped.set(key, [item]);
  }
  return (item: WorkloadObject) => item.metadata.uid
    ? grouped.get(`${item.metadata.namespace ?? ''}/${item.metadata.uid}`) ?? []
    : [];
}
export function indexDeploymentChildren(sets: ReplicaSet[], pods: PodObject[]) {
  const setsForDeployment = childrenByOwner(sets);
  const podsForSet = childrenByOwner(pods);
  return (deployment: Deployment) => {
    const ownedSets = setsForDeployment(deployment);
    return { sets: ownedSets, pods: ownedSets.flatMap(podsForSet) };
  };
}
export function sumPodUsage(pods: PodObject[], metrics?: PodMetricsSnapshot) {
  const active = pods.filter(pod => !isPodTerminated(pod));
  let cpu = 0, memory = 0, count = 0;
  for (const pod of active) {
    const usage = metrics?.byPod[objectKey(pod)];
    if (!usage) continue;
    count++;
    cpu += usage.cpuNanoCores;
    memory += usage.memoryBytes;
  }
  return { cpu: count ? cpu : null, memory: count ? memory : null, count, total: active.length };
}

export function hpasFor(deployment: Deployment, items: Hpa[]) {
  return items.filter(hpa => {
    const ref = hpa.spec?.scaleTargetRef;
    return hpa.metadata.namespace === deployment.metadata.namespace && ref?.kind === 'Deployment'
      && ref.name === deployment.metadata.name && ref.apiVersion?.split('/')[0] === 'apps';
  });
}
const sources = { Resource: 'resource', ContainerResource: 'containerResource', Pods: 'pods', Object: 'object', External: 'external' } as const;
function metricIdentity(metric: Metric) {
  const source = metric[sources[metric.type as keyof typeof sources]];
  const name = source?.metric?.name ?? source?.name ?? metric.type;
  return { key: JSON.stringify([metric.type, name, source?.container]), label: source?.container ? `${name} (${source.container})` : name, source };
}
export function hpaMetrics(hpa: Hpa) {
  const current = new Map(hpa.status?.currentMetrics?.map(m => {
    const { key, source } = metricIdentity(m);
    return [key, source?.current];
  }));
  return (hpa.spec?.metrics ?? []).map(metric => {
    const { label, source } = metricIdentity(metric);
    const target = source?.target;
    const actual = current.get(metricIdentity(metric).key);
    const utilization = target?.type === 'Utilization';
    const field = target?.type === 'AverageValue' ? 'averageValue' : 'value';
    const value = utilization ? actual?.averageUtilization : actual?.[field];
    const goal = utilization ? target?.averageUtilization ?? target?.utilization : target?.[field];
    const display = (n: number | string | undefined) => n === undefined ? 'Unknown' : `${n}${utilization ? '%' : ''}`;
    return `${label.toUpperCase() === 'CPU' ? 'CPU' : label} ${display(value)} / ${display(goal)}`;
  });
}
export function hpaConditions(hpa: Hpa) {
  return (hpa.status?.conditions ?? []).flatMap(c => {
    const limited = c.type === 'ScalingLimited' && c.status === 'True';
    if (!limited && !(['AbleToScale', 'ScalingActive'].includes(c.type) && c.status === 'False')) return [];
    return [(limited ? 'Limited: ' : '') + (c.message || c.reason || c.type)];
  });
}
export function formatAge(timestamp: string | undefined, now: number) {
  const delta = timestamp ? Date.parse(timestamp) : NaN;
  if (!Number.isFinite(delta)) return '—';
  const minutes = Math.max(0, Math.floor((now - delta) / 60_000));
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}d`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h`;
  return `${minutes}m`;
}
