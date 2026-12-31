import { isPodTerminated } from '../overview/data';
import type { PodObject } from '../workloads/data';
import type {
  IngressBackend,
  LabelSelector,
  LoadedResources,
  NamespaceObject,
  NetworkPolicyObject,
  NetworkPolicyPeer,
  NetworkPolicyPort,
  NetworkPolicyRule,
  ServiceObject,
  ServicePort,
  TrafficSnapshot,
} from './resources';
import {
  isEndpointReady,
  matchesPlainSelector,
  matchesSelector,
  policyDirections,
  resolvePodReference,
  SERVICE_NAME_LABEL,
  type HighlightedPath,
} from './topology';

export type Verdict = HighlightedPath['status'];
export type SegmentId = 'rule' | 'service' | 'endpoint' | 'egress' | 'ingress';

export interface PolicyRef {
  namespace: string;
  name: string;
}

export interface Segment {
  id: SegmentId;
  status: Verdict;
  reason: string;
  /** Policies that decide the verdict, or that isolate the Pod when it cannot be decided. */
  policies: PolicyRef[];
  hint?: string;
}

/** One possible backend. Without `podId`, evaluation stopped before a Pod could be identified. */
export interface Branch {
  id: string;
  label: string;
  status: Verdict;
  segments: Segment[];
  sliceNames: string[];
  podId?: string;
}

export interface SimulationResult {
  status: Verdict;
  summary: string;
  branches: Branch[];
}

export type SimulationSource =
  | { kind: 'ingress'; backend: IngressBackend }
  | { kind: 'pod'; pod: PodObject };

export interface PortReference {
  number?: number;
  name?: string;
  protocol?: string;
}

export interface SimulationInput {
  /** Resources of the project that owns the destination Service. */
  snapshot: TrafficSnapshot;
  source: SimulationSource;
  /** Policies in the namespace of a source Pod. */
  sourcePolicies: LoadedResources<NetworkPolicyObject>;
  /** Namespace reads by name. A missing entry has not been read yet. */
  namespaces: Record<string, LoadedResources<NamespaceObject> | undefined>;
  service: string;
  port: PortReference;
}

export const CONTROLLER_HINT = 'Select the ingress controller Pod as the source to evaluate this step.';

export function describeUnavailable(what: string, read: LoadedResources<unknown> | undefined): string {
  if (read?.reason === 'denied') return `You do not have permission to read ${what}.`;
  if (read?.reason === 'failed') return `Could not read ${what}.`;
  return `Still reading ${what}.`;
}

/** true and false are certain. A string explains why the answer cannot be known. */
type Match = boolean | string;

function both(a: Match, b: Match): Match {
  if (a === false || b === false) return false;
  if (a === true) return b;
  return b === true || a === b ? a : `${a} ${b}`;
}

/** The other end of the connection, as a policy peer would see it. */
type Party =
  | { kind: 'pod'; pod: PodObject }
  | { kind: 'controller' }
  | { kind: 'unidentified'; reason: string };

interface Flow {
  protocol: string;
  /** Port on the destination Pod, not the Service port. */
  port?: number;
  destination?: PodObject;
}

type ReadNamespace = (name: string) => LoadedResources<NamespaceObject> | undefined;

const namespaceOf = (object: { metadata: { namespace?: string } }) => object.metadata.namespace ?? '';
const podLabel = (pod: PodObject) => `${namespaceOf(pod)}/${pod.metadata.name}`;

function isEmptySelector(selector: LabelSelector): boolean {
  return !Object.keys(selector.matchLabels ?? {}).length && !selector.matchExpressions?.length;
}

function resolveNamedPorts(pod: PodObject, name: string, protocol: string): number[] {
  const sidecars = (pod.spec?.initContainers ?? []).filter((c) => c.restartPolicy === 'Always');
  return [...(pod.spec?.containers ?? []), ...sidecars].flatMap((container) =>
    (container.ports ?? [])
      .filter((p) => p.name === name && (p.protocol || 'TCP') === protocol)
      .map((p) => p.containerPort),
  );
}

function matchPort(entry: NetworkPolicyPort, flow: Flow): Match {
  if ((entry.protocol || 'TCP') !== flow.protocol) return false;
  if (entry.port === undefined) return true;
  if (typeof entry.port === 'string' && !flow.destination) {
    return `The named port "${entry.port}" cannot be resolved without the destination Pod.`;
  }
  if (flow.port === undefined) return 'The port on the destination Pod is not known.';
  if (typeof entry.port === 'string') {
    return resolveNamedPorts(flow.destination!, entry.port, flow.protocol).includes(flow.port);
  }
  return flow.port >= entry.port && flow.port <= (entry.endPort ?? entry.port);
}

function matchPeer(peer: NetworkPolicyPeer, policyNamespace: string, party: Party, read: ReadNamespace): Match {
  if (peer.ipBlock) {
    return 'No Pod or namespace selector allows this traffic. An ipBlock rule might, but the IP address seen for Pod traffic cannot be derived from configuration.';
  }
  if (!peer.podSelector && !peer.namespaceSelector) return false;
  if (party.kind === 'controller') {
    return 'The result depends on the namespace or labels of the ingress controller.';
  }
  if (party.kind === 'unidentified') return party.reason;
  if (!matchesSelector(peer.podSelector, party.pod.metadata.labels)) return false;
  const namespace = namespaceOf(party.pod);
  if (!peer.namespaceSelector) return namespace === policyNamespace;
  if (isEmptySelector(peer.namespaceSelector)) return true;
  const result = read(namespace);
  if (!result?.loaded) return describeUnavailable(`the labels of namespace ${namespace}`, result);
  return matchesSelector(peer.namespaceSelector, result.items[0]?.metadata.labels);
}

/** Entries are alternatives: one certain match decides, otherwise every undecidable reason is kept. */
function anyOf<T>(entries: T[] | undefined, match: (entry: T) => Match): Match {
  if (!entries?.length) return true;
  const unknown = new Set<string>();
  for (const entry of entries) {
    const result = match(entry);
    if (result === true) return true;
    if (result !== false) unknown.add(result);
  }
  return unknown.size > 0 && [...unknown].join(' ');
}

function samePod(a: PodObject, b: PodObject): boolean {
  return podLabel(a) === podLabel(b) && a.metadata.uid === b.metadata.uid;
}

function evaluateDirection(
  id: 'egress' | 'ingress',
  subject: PodObject,
  party: Party,
  policies: LoadedResources<NetworkPolicyObject>,
  flow: Flow,
  read: ReadNamespace,
): Segment {
  const direction = id === 'egress' ? 'Egress' : 'Ingress';
  const label = podLabel(subject);
  if (subject.spec?.hostNetwork) {
    return {
      id, status: 'Undetermined', policies: [],
      reason: `Pod ${label} uses hostNetwork, so NetworkPolicy behavior depends on the network plugin.`,
    };
  }
  if (party.kind === 'pod' && samePod(subject, party.pod)) {
    return { id, status: 'Allowed', policies: [], reason: 'A Pod can always reach itself.' };
  }
  if (!policies.loaded) {
    return {
      id, status: 'Undetermined', policies: [],
      reason: describeUnavailable(`NetworkPolicies in ${namespaceOf(subject)}`, policies),
    };
  }
  const isolating = policies.items.filter(
    (policy) =>
      namespaceOf(policy) === namespaceOf(subject) &&
      policyDirections(policy).includes(direction) &&
      matchesSelector(policy.spec?.podSelector, subject.metadata.labels),
  );
  const refs = isolating.map((policy) => ({ namespace: namespaceOf(policy), name: policy.metadata.name }));
  if (!isolating.length) {
    return { id, status: 'Allowed', policies: [], reason: `No NetworkPolicy restricts ${id} for ${label}.` };
  }

  const unknown = new Set<string>();
  for (const [index, policy] of isolating.entries()) {
    const rules: NetworkPolicyRule[] = (id === 'egress' ? policy.spec?.egress : policy.spec?.ingress) ?? [];
    for (const rule of rules) {
      const portMatch = anyOf(rule.ports, (entry) => matchPort(entry, flow));
      if (portMatch === false) continue;
      const result = both(
        portMatch,
        anyOf(id === 'egress' ? rule.to : rule.from, (peer) => matchPeer(peer, namespaceOf(policy), party, read)),
      );
      if (result === true) {
        return { id, status: 'Allowed', policies: [refs[index]], reason: `A rule allows this ${id} traffic.` };
      }
      if (result !== false) unknown.add(result);
    }
  }
  // Traffic between a Pod and its own node is always allowed, so a hostNetwork peer cannot be proven blocked.
  if (party.kind === 'pod' && party.pod.spec?.hostNetwork) {
    return {
      id, status: 'Undetermined', policies: refs,
      reason: `Pod ${podLabel(party.pod)} uses hostNetwork, so policies may see its node instead of the Pod.`,
    };
  }
  if (unknown.size) {
    return {
      id, status: 'Undetermined', policies: refs, reason: [...unknown].join(' '),
      ...(party.kind === 'controller' ? { hint: CONTROLLER_HINT } : {}),
    };
  }
  return { id, status: 'Blocked', policies: refs, reason: `No rule allows this ${id} traffic for ${label}.` };
}

function combine(statuses: Verdict[]): Verdict {
  if (statuses.includes('Blocked')) return 'Blocked';
  return statuses.includes('Undetermined') ? 'Undetermined' : 'Allowed';
}

const portText = (port: PortReference) =>
  [port.name, port.number].filter((v) => v !== undefined).join(':') + (port.protocol ? `/${port.protocol}` : '');

export function findServicePort(service: ServiceObject, ref: PortReference): ServicePort | undefined {
  if (ref.number === undefined && ref.name === undefined) return undefined;
  return service.spec?.ports?.find(
    (p) =>
      (ref.number === undefined || p.port === ref.number) &&
      (ref.name === undefined || p.name === ref.name) &&
      (ref.protocol === undefined || (p.protocol || 'TCP') === ref.protocol),
  );
}

function evaluateRule(input: SimulationInput, port: ServicePort | undefined): Segment {
  const segment = (status: Verdict, reason: string): Segment => ({ id: 'rule', status, reason, policies: [] });
  if (input.source.kind === 'pod') {
    return segment('Allowed', 'The Pod calls the Service directly, so no Ingress rule applies.');
  }
  const backend = input.source.backend.service;
  if (!backend) return segment('Undetermined', 'This rule uses a resource backend, which has no Service or Pod to evaluate.');
  if (backend.name !== input.service) {
    return segment('Blocked', `The rule sends traffic to Service ${backend.name}, not ${input.service}.`);
  }
  const { name, number } = backend.port ?? {};
  // When the Service lacks the port, the reference itself is compared and the Service step reports the breakpoint.
  const selected = port ? { name: port.name, number: port.port } : input.port;
  const matches = number !== undefined ? number === selected.number : name !== undefined && name === selected.name;
  if (!matches) {
    return segment('Blocked', `The rule uses port ${portText({ name, number }) || 'unspecified'} of Service ${backend.name}, not the selected port.`);
  }
  return segment('Allowed', `The rule sends traffic to Service ${backend.name} on port ${portText({ name, number })}.`);
}

function evaluateService(input: SimulationInput, service: ServiceObject | undefined, port: ServicePort | undefined): Segment {
  const segment = (status: Verdict, reason: string): Segment => ({ id: 'service', status, reason, policies: [] });
  if (!input.snapshot.services.loaded) {
    return segment('Undetermined', describeUnavailable('Services', input.snapshot.services));
  }
  if (!service) return segment('Blocked', `Service ${input.service} does not exist.`);
  if (service.spec?.type === 'ExternalName') {
    return segment('Undetermined', `Service ${input.service} points to an external name, which has no Pod to evaluate.`);
  }
  if (!port) return segment('Blocked', `Service ${input.service} does not expose port ${portText(input.port)}.`);
  return segment('Allowed', `Service ${input.service} exposes port ${port.port}/${port.protocol || 'TCP'}.`);
}

interface Backend {
  id: string;
  label: string;
  sliceNames: string[];
  port?: number;
  podId?: string;
  pod?: PodObject;
  /** Set when the endpoint is usable but the Pod or port behind it is not certain. */
  problem?: string;
}

function findBackends(input: SimulationInput, service: ServiceObject, port: ServicePort): Backend[] | Segment & { sliceNames: string[] } {
  const { endpointSlices, pods } = input.snapshot;
  const failure = (status: Verdict, reason: string, sliceNames: string[] = []) =>
    ({ id: 'endpoint' as const, status, reason, policies: [], sliceNames });
  if (!endpointSlices.loaded) return failure('Undetermined', describeUnavailable('Endpoints', endpointSlices));

  const namespace = namespaceOf(service);
  const protocol = port.protocol || 'TCP';
  const slices = endpointSlices.items.filter(
    (slice) => namespaceOf(slice) === namespace && slice.metadata.labels?.[SERVICE_NAME_LABEL] === service.metadata.name,
  );
  const backends = new Map<string, Backend>();
  let ready = false;
  for (const slice of slices) {
    const slicePorts = (slice.ports ?? []).filter(
      (p) => (p.name ?? '') === (port.name ?? '') && (p.protocol || 'TCP') === protocol,
    );
    for (const endpoint of slice.endpoints ?? []) {
      if (!isEndpointReady(endpoint) || !endpoint.addresses?.length) continue;
      ready = true;
      const address = endpoint.addresses[0];
      const reference = resolvePodReference(endpoint.targetRef, namespace, pods);
      for (const { port: number } of slicePorts) {
        // Dual-stack Services list the same Pod once per address family.
        const id = `${reference?.id ?? address}:${number ?? ''}`;
        const known = backends.get(id);
        if (known) {
          if (!known.sliceNames.includes(slice.metadata.name)) known.sliceNames.push(slice.metadata.name);
          continue;
        }
        let problem: string | undefined;
        if (!reference) problem = `Endpoint ${address} does not refer to a Pod.`;
        else if (!pods.loaded) problem = describeUnavailable(`Pods in ${namespace}`, pods);
        else if (!reference.pod) problem = `The identity of Pod ${reference.namespace}/${reference.name} behind ${address} could not be verified.`;
        else if (number === undefined) problem = `Endpoint ${address} does not declare its port.`;
        backends.set(id, {
          id, port: number, problem, sliceNames: [slice.metadata.name], podId: reference?.id, pod: reference?.pod,
          label: `${reference?.name ?? address}${number === undefined ? '' : ':' + number}`,
        });
      }
    }
  }
  if (backends.size) return [...backends.values()].sort((a, b) => a.id.localeCompare(b.id));

  const sliceNames = slices.map((slice) => slice.metadata.name);
  const selector = service.spec?.selector;
  if (ready) return failure('Blocked', `No ready endpoint serves port ${port.name || port.port}/${protocol}.`, sliceNames);
  if (
    selector && Object.keys(selector).length && pods.loaded &&
    !pods.items.some((pod) => namespaceOf(pod) === namespace && !isPodTerminated(pod) && matchesPlainSelector(selector, pod.metadata.labels))
  ) {
    return failure('Blocked', 'The Service selector matches no active Pods.', sliceNames);
  }
  return failure('Blocked', `Service ${service.metadata.name} has no ready endpoints.`, sliceNames);
}

function evaluate(input: SimulationInput, read: ReadNamespace): Branch[] {
  const { source, snapshot } = input;
  const service = snapshot.services.items.find((s) => s.metadata.name === input.service);
  const port = service && findServicePort(service, input.port);
  const protocol = port?.protocol || input.port.protocol || 'TCP';

  function egress(party: Party, flow: Flow): Segment {
    if (source.kind === 'ingress') {
      return {
        id: 'egress', status: 'Undetermined', policies: [], hint: CONTROLLER_HINT,
        reason: 'The ingress controller Pod is not identified, so its egress policies cannot be evaluated.',
      };
    }
    return evaluateDirection('egress', source.pod, party, input.sourcePolicies, flow, read);
  }
  /** Ends a route that has no identified backend. A certain break leaves the later steps unvisited. */
  function stop(done: Segment[], sliceNames: string[] = []): Branch[] {
    const last = done[done.length - 1];
    const skipped = (id: SegmentId): Segment => ({
      id, status: 'Undetermined', policies: [], reason: 'Not evaluated because an earlier step did not complete.',
    });
    const segments = [...done];
    for (const id of ['service', 'endpoint', 'egress', 'ingress'] as const) {
      if (segments.some((segment) => segment.id === id)) continue;
      segments.push(id === 'egress' && last.status === 'Undetermined' && last.id !== 'rule'
        ? egress({ kind: 'unidentified', reason: 'The destination Pod is not known.' }, { protocol })
        : skipped(id));
    }
    return [{ id: 'none', label: 'No backend', status: combine(segments.map((s) => s.status)), segments, sliceNames }];
  }

  const rule = evaluateRule(input, port);
  if (rule.status !== 'Allowed') return stop([rule]);
  const serviceSegment = evaluateService(input, service, port);
  if (serviceSegment.status !== 'Allowed' || !service || !port) return stop([rule, serviceSegment]);
  const backends = findBackends(input, service, port);
  if (!Array.isArray(backends)) {
    const { sliceNames, ...segment } = backends;
    return stop([rule, serviceSegment, segment], sliceNames);
  }

  return backends.map((backend) => {
    const flow: Flow = { protocol, port: backend.port, destination: backend.pod };
    const sourceParty: Party = source.kind === 'pod' ? { kind: 'pod', pod: source.pod } : { kind: 'controller' };
    const segments: Segment[] = [
      rule,
      serviceSegment,
      {
        id: 'endpoint', status: backend.problem ? 'Undetermined' : 'Allowed', policies: [],
        reason: backend.problem ?? `${backend.label} is ready.`,
      },
      egress(
        backend.pod ? { kind: 'pod', pod: backend.pod } : { kind: 'unidentified', reason: 'The destination Pod is not known.' },
        flow,
      ),
      backend.pod
        ? evaluateDirection('ingress', backend.pod, sourceParty, snapshot.networkPolicies, flow, read)
        : { id: 'ingress', status: 'Undetermined', policies: [], reason: 'The destination Pod is not known, so its policies cannot be evaluated.' },
    ];
    return {
      id: backend.id, label: backend.label, status: combine(segments.map((s) => s.status)),
      segments, sliceNames: backend.sliceNames, podId: backend.podId,
    };
  });
}

/**
 * Infers whether standard Kubernetes configuration lets the source reach the Service port.
 * It sends nothing, and it does not know about CiliumNetworkPolicy.
 */
export function simulate(input: SimulationInput): SimulationResult {
  const branches = evaluate(input, (name) => input.namespaces[name]);
  const statuses = new Set(branches.map((branch) => branch.status));
  if (statuses.size > 1) {
    const counts = [...statuses].map((s) => `${branches.filter((b) => b.status === s).length} ${s}`).join(', ');
    return { status: 'Undetermined', branches, summary: `The result depends on which backend receives the traffic: ${counts}.` };
  }
  const { status } = branches[0];
  const summary = {
    Allowed: 'Every step allows this traffic.',
    Blocked: 'At least one step blocks this traffic.',
    Undetermined: 'Configuration alone does not decide this traffic.',
  }[status];
  return { status, branches, summary };
}

/** Namespaces whose labels a selector needs, so that nothing else is requested. */
export function requiredNamespaces(input: SimulationInput): string[] {
  const names = new Set<string>();
  evaluate(input, (name) => {
    names.add(name);
    return undefined;
  });
  return [...names].sort();
}
