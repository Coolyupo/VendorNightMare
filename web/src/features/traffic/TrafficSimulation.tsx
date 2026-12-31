import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api, segment } from '../../api/client';
import { Icon } from '../../components/Icon';
import type { Access } from '../../rbac/Can';
import { isPodTerminated } from '../overview/data';
import { pods as podsResource, type PodObject, type WorkloadObject } from '../workloads/data';
import { useResourceList } from '../workloads/useResourceList';
import { useAccessReview } from '../workloads/Workloads';
import {
  networkPolicies as networkPoliciesResource,
  type LoadedResources,
  type NamespaceObject,
  type NetworkPolicyObject,
  type TrafficSnapshot,
} from './resources';
import {
  findServicePort,
  requiredNamespaces,
  simulate,
  type PortReference,
  type SegmentId,
  type SimulationInput,
  type SimulationSource,
  type Verdict,
} from './simulation';
import type { SimulatedRoute, Topology } from './topology';

const SEGMENT_TITLES: Record<SegmentId, string> = {
  rule: 'Ingress rule',
  service: 'Service',
  endpoint: 'Endpoint',
  egress: 'Source egress',
  ingress: 'Destination ingress',
};
const NAMESPACE_PATTERN = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const listNamespaces: Access = { group: '', resource: 'namespaces', verb: 'list' };

interface Choice {
  kind: 'pod' | 'ingress';
  namespace: string;
  source: string;
  service: string;
  port: string;
}

type Review = ReturnType<typeof useAccessReview>;

/** Merges a permission review with the read it guards, so an unusable read keeps its cause. */
function guarded<T>(review: Review, read: { items: T[]; isLoading: boolean; error: unknown }): LoadedResources<T> {
  const denied = review.denied || read.error instanceof ApiError && read.error.status === 403;
  if (denied) return { loaded: false, items: [], reason: 'denied' };
  if (review.error || read.error) return { loaded: false, items: [], reason: 'failed' };
  if (!review.allowed || read.isLoading) return { loaded: false, items: [], reason: 'loading' };
  return { loaded: true, items: read.items };
}

/** Lists a namespace outside the project only after its own permission is confirmed. */
function useGuardedList<T extends WorkloadObject>(resource: typeof podsResource, namespace: string | undefined) {
  const review = useAccessReview(
    namespace ? { group: resource.group, resource: resource.name, verb: 'list', namespace } : undefined,
  );
  const list = useResourceList<T>(resource, { kind: 'project', namespace: namespace ?? '' }, {
    enabled: !!namespace && review.allowed,
  });
  return guarded(review, list);
}

function useNamespace(name: string | undefined): LoadedResources<NamespaceObject> {
  // The API server authorizes a named namespace read inside that namespace, so project grants count.
  const review = useAccessReview(name ? { group: '', resource: 'namespaces', verb: 'get', namespace: name, name } : undefined);
  const query = useQuery({
    queryKey: ['traffic-namespace', name],
    enabled: !!name && review.allowed,
    refetchInterval: 30_000,
    queryFn: ({ signal }): Promise<NamespaceObject> => api('/api/v1/namespaces/' + segment(name!), 'GET', undefined, {}, signal),
  });
  return guarded(review, { items: query.data ? [query.data] : [], isLoading: query.isPending, error: query.error });
}

const podKey = (pod: PodObject) => JSON.stringify([pod.metadata.namespace, pod.metadata.name, pod.metadata.uid]);
const portKey = (port: PortReference) => JSON.stringify([port.number ?? null, port.name ?? null, port.protocol ?? null]);
function readPortKey(key: string): PortReference {
  const [number, name, protocol] = JSON.parse(key) as [number | null, string | null, string | null];
  return { number: number ?? undefined, name: name ?? undefined, protocol: protocol ?? undefined };
}
const portLabel = ({ number, name, protocol }: PortReference) =>
  [name, number].filter((v) => v !== undefined).join(':') + (protocol ? `/${protocol}` : '');

export function useTrafficSimulation({ namespace, snapshot, topology, active }: {
  namespace: string;
  snapshot: TrafficSnapshot;
  topology: Topology;
  active: boolean;
}) {
  const [choice, setChoice] = useState<Choice>({ kind: 'pod', namespace, source: '', service: '', port: '' });
  const [submitted, setSubmitted] = useState<Choice | null>(null);
  const [branchId, setBranchId] = useState('');

  const canListNamespaces = useAccessReview(active ? listNamespaces : undefined);
  const namespaceList = useQuery({
    queryKey: ['traffic-namespaces'],
    enabled: active && canListNamespaces.allowed,
    refetchInterval: 60_000,
    queryFn: async ({ signal }) =>
      ((await api('/api/v1/namespaces', 'GET', undefined, {}, signal)).items as WorkloadObject[]).map((n) => n.metadata.name).sort(),
  });
  const namespaceNames = canListNamespaces.allowed && !namespaceList.isError ? namespaceList.data : undefined;

  const outside = active && choice.kind === 'pod' && choice.namespace !== namespace ? choice.namespace : undefined;
  const outsidePods = useGuardedList<PodObject>(podsResource, outside);
  const outsidePolicies = useGuardedList<NetworkPolicyObject>(networkPoliciesResource, submitted ? outside : undefined);
  const podRead = outside ? outsidePods : snapshot.pods;
  const podOptions = podRead.items
    .filter((pod) => !isPodTerminated(pod))
    .sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
  const ingressOptions = topology.nodes.filter((node) => node.type === 'ingress' && node.backend);

  const backend = choice.kind === 'ingress' ? ingressOptions.find((node) => node.id === choice.source)?.backend?.service : undefined;
  const service = snapshot.services.items.find((s) => s.metadata.name === choice.service);
  const serviceOptions = snapshot.services.items.map((s) => ({ name: s.metadata.name, missing: false }));
  if (backend && !serviceOptions.some((s) => s.name === backend.name)) serviceOptions.push({ name: backend.name, missing: true });
  serviceOptions.sort((a, b) => a.name.localeCompare(b.name));
  const portOptions = portsOf(choice.service, backend).map((port) => ({
    key: portKey(port), label: portLabel(port) + (service && !findServicePort(service, port) ? ' (not exposed)' : ''),
  }));

  function portsOf(name: string, target: typeof backend): PortReference[] {
    const object = snapshot.services.items.find((s) => s.metadata.name === name);
    const ports: PortReference[] = (object?.spec?.ports ?? []).map((p) => ({ number: p.port, name: p.name, protocol: p.protocol || 'TCP' }));
    // The port of a broken rule stays selectable so that its breakpoint can be explained.
    const reference = target?.name === name ? target.port : undefined;
    if (reference && !(object && findServicePort(object, reference))) ports.push({ number: reference.number, name: reference.name });
    // A Service such as ExternalName may declare no port at all.
    return ports.length || !object ? ports : [{}];
  }

  function change(next: Partial<Choice>) {
    setSubmitted(null);
    setBranchId('');
    setChoice((old) => ({ ...old, ...next }));
  }

  const source = useMemo((): SimulationSource | undefined => {
    if (!submitted) return undefined;
    if (submitted.kind === 'ingress') {
      const node = topology.nodes.find((n) => n.id === submitted.source);
      return node?.backend && { kind: 'ingress', backend: node.backend };
    }
    const pod = podRead.items.find((p) => podKey(p) === submitted.source && !isPodTerminated(p));
    return pod && { kind: 'pod', pod };
  }, [submitted, topology.nodes, podRead.items]);

  const input: Omit<SimulationInput, 'namespaces'> | undefined = submitted && source ? {
    snapshot, source, service: submitted.service, port: readPortKey(submitted.port),
    sourcePolicies: outside ? outsidePolicies : snapshot.networkPolicies,
  } : undefined;
  const required = input && active ? requiredNamespaces({ ...input, namespaces: {} }) : [];
  // Selectors can only ask about the two ends of the connection.
  const ownNamespace = useNamespace(required.includes(namespace) ? namespace : undefined);
  const otherNamespace = useNamespace(outside && required.includes(outside) ? outside : undefined);
  const result = input && simulate({
    ...input, namespaces: { ...(outside ? { [outside]: otherNamespace } : {}), [namespace]: ownNamespace },
  });
  const pending = !!input && [
    ...(outside ? [outsidePolicies] : []),
    ...(required.includes(namespace) ? [ownNamespace] : []),
    ...(outside && required.includes(outside) ? [otherNamespace] : []),
    snapshot.networkPolicies, snapshot.pods, snapshot.services, snapshot.endpointSlices,
  ].some((read) => read.reason === 'loading');
  const branch = result?.branches.find((b) => b.id === branchId) ?? result?.branches[0];

  let route: SimulatedRoute | undefined;
  if (submitted && source && branch && !pending) {
    const policies = (id: SegmentId) => branch.segments.find((s) => s.id === id)?.policies ?? [];
    route = {
      status: branch.status,
      source: source.kind === 'pod'
        ? { name: source.pod.metadata.name, namespace: source.pod.metadata.namespace ?? '' }
        : { nodeId: submitted.source },
      // A rule that sends traffic elsewhere breaks before it reaches the selected Service.
      service: branch.segments[0].status === 'Allowed' ? submitted.service : undefined,
      sliceNames: branch.sliceNames,
      podId: branch.podId,
      sourcePolicies: policies('egress'),
      backendPolicies: policies('ingress'),
    };
  }

  return {
    choice, change, namespaceNames, podRead, podOptions, ingressOptions, serviceOptions, portOptions, portsOf,
    project: namespace, submitted: !!submitted, sourceLost: !!submitted && !source, pending, result, branch, route,
    selectBranch: setBranchId,
    run: () => { setBranchId(''); setSubmitted(choice); },
    clear: () => { setBranchId(''); setSubmitted(null); },
  };
}

function StatusBadge({ status }: { status: Verdict }) {
  return <span className={`traffic-path-badge traffic-path-${status.toLowerCase()}`}>{status}</span>;
}

export function TrafficSimulation({ simulation, onRun }: {
  simulation: ReturnType<typeof useTrafficSimulation>;
  onRun: () => void;
}) {
  const { choice, change, namespaceNames, podRead, result, branch } = simulation;
  const [draft, setDraft] = useState(choice.namespace);
  const [namespaceError, setNamespaceError] = useState('');
  const ready = choice.source && choice.service && choice.port;

  function applyNamespace() {
    const value = draft.trim();
    if (!NAMESPACE_PATTERN.test(value)) {
      setNamespaceError('Enter a valid namespace name.');
      return;
    }
    setNamespaceError('');
    if (value !== choice.namespace) change({ namespace: value, source: '' });
  }
  function selectService(name: string) {
    const ports = simulation.portsOf(name, undefined);
    return { service: name, port: ports.length === 1 ? portKey(ports[0]) : '' };
  }
  function selectRule(id: string) {
    const target = simulation.ingressOptions.find((node) => node.id === id)?.backend?.service;
    if (!target) return change({ source: id });
    const ports = simulation.portsOf(target.name, target);
    const { number, name } = target.port ?? {};
    const match = ports.find((p) => number !== undefined ? p.number === number : name !== undefined && p.name === name);
    change({ source: id, service: target.name, port: match ? portKey(match) : '' });
  }

  return (
    <section className="traffic-simulation" aria-label="Path simulation">
      <header>
        <div>
          <h2>Path Simulation</h2>
          <p className="section-hint">
            Results are inferred from cluster configuration. They are not real packets or live traffic, and CiliumNetworkPolicy is not included.
          </p>
        </div>
        {/* The result below announces the same verdict. */}
        {result && !simulation.pending && <span aria-hidden="true"><StatusBadge status={result.status} /></span>}
      </header>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        simulation.run();
        onRun();
      }}>
        <label>Source type
          <select value={choice.kind} onChange={(e) => change({ kind: e.target.value as Choice['kind'], source: '' })}>
            <option value="pod">Pod</option>
            <option value="ingress">Ingress rule</option>
          </select>
        </label>
        {choice.kind === 'pod' && (namespaceNames ? (
          <label>Source namespace
            <select value={choice.namespace} onChange={(e) => {
              setDraft(e.target.value);
              change({ namespace: e.target.value, source: '' });
            }}>
              {[...new Set([simulation.project, choice.namespace, ...namespaceNames])].map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
        ) : (
          <div className="traffic-simulation-namespace">
            <label>Source namespace
              <input
                value={draft} autoComplete="off" spellCheck={false}
                aria-invalid={!!namespaceError} aria-describedby={namespaceError ? 'simulation-namespace-error' : undefined}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  applyNamespace();
                }}
              />
            </label>
            <button type="button" onClick={applyNamespace}>Load Pods</button>
            {namespaceError && <p role="alert" id="simulation-namespace-error">{namespaceError}</p>}
          </div>
        ))}
        {choice.kind === 'pod' ? (
          <label>Source Pod
            <select value={choice.source} onChange={(e) => change({ source: e.target.value })}>
              <option value="">Select a Pod</option>
              {simulation.podOptions.map((pod) => <option key={podKey(pod)} value={podKey(pod)}>{pod.metadata.name}</option>)}
            </select>
          </label>
        ) : (
          <label>Source rule
            <select value={choice.source} onChange={(e) => selectRule(e.target.value)}>
              <option value="">Select a rule</option>
              {simulation.ingressOptions.map((node) => (
                <option key={node.id} value={node.id}>{node.name} · {node.details[0]}</option>
              ))}
            </select>
          </label>
        )}
        <label>Destination Service
          <select value={choice.service} onChange={(e) => change(selectService(e.target.value))}>
            <option value="">Select a Service</option>
            {simulation.serviceOptions.map(({ name, missing }) => (
              <option key={name} value={name}>{name}{missing ? ' (missing)' : ''}</option>
            ))}
          </select>
        </label>
        <label>Destination port
          <select value={choice.port} disabled={!choice.service} onChange={(e) => change({ port: e.target.value })}>
            <option value="">Select a port</option>
            {simulation.portOptions.map(({ key, label }) => <option key={key} value={key}>{label || 'No declared port'}</option>)}
          </select>
        </label>
        <div className="traffic-simulation-actions">
          <button className="filled icon-label" disabled={!ready}><Icon name="play" size={16} />Simulate</button>
          {simulation.submitted && <button type="button" className="text" onClick={simulation.clear}>Clear simulation</button>}
        </div>
      </form>
      {choice.kind === 'pod' && !podRead.loaded && (
        <p className="traffic-hint" aria-live="polite">
          {podRead.reason === 'denied' ? `You do not have permission to list Pods in ${choice.namespace}.`
            : podRead.reason === 'failed' ? `Could not load Pods in ${choice.namespace}.` : `Loading Pods in ${choice.namespace}…`}
        </p>
      )}
      <div aria-live="polite">
        {simulation.sourceLost && <p>The selected source is no longer available. Select a source again.</p>}
        {simulation.pending && <p>Reading the configuration needed for this path…</p>}
        {result && branch && !simulation.pending && (
          <section className="traffic-simulation-result" aria-label="Simulation result">
            <h3>Result <StatusBadge status={result.status} /></h3>
            <p>{result.summary}</p>
            {result.branches.length > 1 && (
              <label>Backend
                <select value={branch.id} onChange={(e) => simulation.selectBranch(e.target.value)}>
                  {result.branches.map((b) => <option key={b.id} value={b.id}>{b.label} · {b.status}</option>)}
                </select>
              </label>
            )}
            <ol>
              {branch.segments.map((item) => (
                <li key={item.id} data-segment={item.id}>
                  <h4>{SEGMENT_TITLES[item.id]} <StatusBadge status={item.status} /></h4>
                  <p>{item.reason}</p>
                  {item.policies.length > 0 && (
                    <p>NetworkPolicy: {item.policies.map((p) => `${p.namespace}/${p.name}`).join(', ')}</p>
                  )}
                  {item.hint && <p>{item.hint}</p>}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </section>
  );
}
