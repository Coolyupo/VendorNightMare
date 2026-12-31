import { isPodTerminated } from '../overview/data';
import type { PodObject } from '../workloads/data';
import type {
  EndpointEntry,
  EndpointSliceObject,
  IngressBackend,
  IngressObject,
  LabelSelector,
  LoadedResources,
  NetworkPolicyObject,
  ServiceObject,
  ServicePort,
  TrafficSnapshot,
} from './resources';

export type NodeType = 'ingress' | 'service' | 'endpoints' | 'pod' | 'policy';

export type BreakpointKind =
  | 'service-missing'
  | 'port-missing'
  | 'no-matching-pods'
  | 'no-ready-endpoints';

export interface Breakpoint {
  kind: BreakpointKind;
  message: string;
}

export interface TopologyNode {
  id: string;
  type: NodeType;
  column: number;
  name: string;
  namespace: string;
  details: string[];
  missing?: boolean;
  /** Set on Pod nodes when the targetRef was verified against a loaded Pod in the same namespace (and UID if present). */
  resolved?: boolean;
  /** Verified or referenced object UID when available. */
  uid?: string;
  breakpoints: Breakpoint[];
  policies?: string[];
  /** Structured backend of an Ingress rule or default backend. */
  backend?: IngressBackend;
  /** Added by a simulation. It is not part of the discovered topology. */
  simulated?: boolean;
}

export interface TopologyEdge {
  id: string;
  from: string;
  to: string;
  kind: 'flow' | 'policy';
  label?: string;
  broken?: boolean;
  ready?: boolean;
}

export interface Topology {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
}

export interface HighlightedPath {
  nodeIds: string[];
  edgeIds: string[];
  status: 'Allowed' | 'Blocked' | 'Undetermined';
}

export const SERVICE_NAME_LABEL = 'kubernetes.io/service-name';

export function matchesSelector(
  selector: LabelSelector | undefined,
  labels?: Record<string, string>,
): boolean {
  if (!selector) return true;
  if (selector.matchLabels) {
    for (const [key, expected] of Object.entries(selector.matchLabels)) {
      if (!labels || labels[key] !== expected) return false;
    }
  }
  if (selector.matchExpressions) {
    for (const expr of selector.matchExpressions) {
      const hasKey = labels !== undefined && Object.hasOwn(labels, expr.key);
      const val = hasKey ? labels[expr.key] : undefined;
      const values = expr.values ?? [];
      switch (expr.operator) {
        case 'In':
          if (!hasKey || val === undefined || !values.includes(val)) return false;
          break;
        case 'NotIn':
          if (hasKey && val !== undefined && values.includes(val)) return false;
          break;
        case 'Exists':
          if (!hasKey) return false;
          break;
        case 'DoesNotExist':
          if (hasKey) return false;
          break;
        default:
          return false;
      }
    }
  }
  return true;
}

export function policyDirections(policy: NetworkPolicyObject): string[] {
  if (policy.spec?.policyTypes?.length) {
    return [...policy.spec.policyTypes];
  }
  const dirs = ['Ingress'];
  if (policy.spec?.egress && policy.spec.egress.length > 0) {
    dirs.push('Egress');
  }
  return dirs;
}

export function formatSelector(selector: LabelSelector | undefined): string {
  if (!selector) return 'All Pods';
  const parts: string[] = [];
  for (const [key, val] of Object.entries(selector.matchLabels ?? {})) {
    parts.push(`${key}=${val}`);
  }
  for (const expr of selector.matchExpressions ?? []) {
    if (expr.operator === 'Exists') parts.push(expr.key);
    else if (expr.operator === 'DoesNotExist') parts.push(`!${expr.key}`);
    else parts.push(`${expr.key} ${expr.operator} (${(expr.values ?? []).join(', ')})`);
  }
  return parts.length > 0 ? parts.join(', ') : 'All Pods';
}

export function isEndpointReady(endpoint: EndpointEntry): boolean {
  return endpoint.conditions?.ready !== false;
}

function formatServicePort(port: ServicePort): string {
  const proto = port.protocol || 'TCP';
  const namePrefix = port.name ? `${port.name}:` : '';
  const target = port.targetPort !== undefined ? ` → ${port.targetPort}` : '';
  return `${namePrefix}${port.port}/${proto}${target}`;
}

function findMatchingServicePort(
  service: ServiceObject,
  portRef: { name?: string; number?: number } | undefined,
): boolean {
  if (!portRef || (portRef.name === undefined && portRef.number === undefined)) return true;
  const ports = service.spec?.ports ?? [];
  return ports.some(
    (p) =>
      (portRef.number !== undefined && p.port === portRef.number) ||
      (portRef.name !== undefined && p.name === portRef.name),
  );
}

function formatBackendPortLabel(portRef: { name?: string; number?: number } | undefined): string | undefined {
  if (!portRef) return undefined;
  if (portRef.name !== undefined && portRef.number !== undefined) {
    return `${portRef.name} (${portRef.number})`;
  }
  if (portRef.number !== undefined) return String(portRef.number);
  if (portRef.name !== undefined) return portRef.name;
  return undefined;
}

export function matchesPlainSelector(
  selector: Record<string, string>,
  labels?: Record<string, string>,
): boolean {
  return Object.entries(selector).every(([key, val]) => labels?.[key] === val);
}

export interface PodReference {
  /** Topology node ID. Unverified references get an ID of their own. */
  id: string;
  name: string;
  namespace: string;
  uid?: string;
  crossNamespace: boolean;
  uidMismatch: boolean;
  /** Set only when the reference is verified against a loaded Pod. */
  pod?: PodObject;
}

export function resolvePodReference(
  ref: EndpointEntry['targetRef'],
  sliceNamespace: string,
  pods: LoadedResources<PodObject>,
  find = (namespace: string, name: string) =>
    pods.items.find((p) => (p.metadata.namespace ?? '') === namespace && p.metadata.name === name),
): PodReference | undefined {
  if (ref?.kind !== 'Pod' || !ref.name) return undefined;
  const { name, uid } = ref;
  const namespace = ref.namespace ?? sliceNamespace;
  const crossNamespace = Boolean(sliceNamespace && namespace && namespace !== sliceNamespace);
  const candidate = pods.loaded ? find(namespace, name) : undefined;
  const uidMatches = !uid || candidate?.metadata.uid === uid;
  const uidMismatch = Boolean(candidate && !uidMatches);
  const id = crossNamespace
    ? `pod/${namespace}/${name}${uid ? `@${uid}` : ''}`
    : uidMismatch
      ? `pod/${name}@${uid}`
      : `pod/${name}`;
  return {
    id, name, namespace, uid, crossNamespace, uidMismatch,
    pod: !crossNamespace && uidMatches ? candidate : undefined,
  };
}

export function buildTopology(input: TrafficSnapshot): Topology {
  const edges: TopologyEdge[] = [];

  const sortedServices = [...input.services.items].sort((a, b) =>
    a.metadata.name.localeCompare(b.metadata.name),
  );
  const serviceByName = new Map<string, ServiceObject>();
  const serviceNodes = new Map<string, TopologyNode>();

  const slicesByService = new Map<string, EndpointSliceObject[]>();
  const sortedSlices = [...input.endpointSlices.items].sort((a, b) =>
    a.metadata.name.localeCompare(b.metadata.name),
  );
  for (const slice of sortedSlices) {
    const svcName = slice.metadata.labels?.[SERVICE_NAME_LABEL];
    if (svcName) {
      const list = slicesByService.get(svcName);
      if (list) list.push(slice);
      else slicesByService.set(svcName, [slice]);
    }
  }

  const activePods = input.pods.items.filter((pod) => !isPodTerminated(pod));
  const podByNsName = new Map<string, PodObject>();
  for (const pod of input.pods.items) {
    podByNsName.set(`${pod.metadata.namespace ?? ''}/${pod.metadata.name}`, pod);
  }

  // 1. Service nodes (column 1)
  for (const svc of sortedServices) {
    const name = svc.metadata.name;
    const namespace = svc.metadata.namespace ?? '';
    serviceByName.set(name, svc);
    const breakpoints: Breakpoint[] = [];
    const svcType = svc.spec?.type || 'ClusterIP';
    const isExternalName = svcType === 'ExternalName';
    const selector = svc.spec?.selector;
    const hasSelector = Boolean(selector && Object.keys(selector).length > 0);

    let hasNoMatchingPods = false;
    if (!isExternalName && hasSelector && selector && input.pods.loaded) {
      const matched = activePods.some((pod) => matchesPlainSelector(selector, pod.metadata.labels));
      if (!matched) {
        hasNoMatchingPods = true;
        breakpoints.push({
          kind: 'no-matching-pods',
          message: 'Service selector matches no active Pods.',
        });
      }
    }

    if (!isExternalName && !hasNoMatchingPods && input.endpointSlices.loaded) {
      const ownSlices = slicesByService.get(name) ?? [];
      const hasReadyAddress = ownSlices.some((slice) =>
        (slice.endpoints ?? []).some(
          (ep) => isEndpointReady(ep) && (ep.addresses?.length ?? 0) > 0,
        ),
      );
      if (!hasReadyAddress) {
        breakpoints.push({
          kind: 'no-ready-endpoints',
          message: 'Service has no ready endpoints.',
        });
      }
    }

    const details: string[] = [];
    if (isExternalName) {
      details.push(`ExternalName → ${svc.spec?.externalName || '—'}`);
    } else if (svc.spec?.ports?.length) {
      details.push(...svc.spec.ports.map(formatServicePort));
    } else {
      details.push(svcType);
    }

    serviceNodes.set(name, {
      id: `service/${name}`,
      type: 'service',
      column: 1,
      name,
      namespace,
      details,
      breakpoints,
    });
  }

  // 2. Ingress rule nodes (column 0) and missing Services (column 1)
  const missingServices = new Map<string, TopologyNode>();
  const ingressNodes: Array<{ node: TopologyNode; targetService?: string }> = [];
  const sortedIngresses = [...input.ingresses.items].sort((a, b) =>
    a.metadata.name.localeCompare(b.metadata.name),
  );

  function wireBackend(
    ing: IngressObject,
    nodeId: string,
    details: string[],
    backend: IngressBackend | undefined,
  ): { node: TopologyNode; targetService?: string } {
    const ingName = ing.metadata.name;
    const namespace = ing.metadata.namespace ?? '';
    const breakpoints: Breakpoint[] = [];
    let targetService: string | undefined;

    if (backend?.service?.name) {
      const svcName = backend.service.name;
      targetService = svcName;
      const portLabel = formatBackendPortLabel(backend.service.port);
      const svc = serviceByName.get(svcName);
      let broken = false;

      if (input.services.loaded) {
        if (!svc) {
          broken = true;
          const msg = `Backend Service "${svcName}" does not exist.`;
          breakpoints.push({ kind: 'service-missing', message: msg });
          if (!missingServices.has(svcName)) {
            missingServices.set(svcName, {
              id: `service/${svcName}`,
              type: 'service',
              column: 1,
              name: svcName,
              namespace,
              missing: true,
              details: ['Missing Service'],
              breakpoints: [{ kind: 'service-missing', message: `Service "${svcName}" was not found.` }],
            });
          }
        } else if (!findMatchingServicePort(svc, backend.service.port)) {
          broken = true;
          breakpoints.push({
            kind: 'port-missing',
            message: `Service "${svcName}" does not expose port ${portLabel ?? 'specified'}.`,
          });
        }
      }

      if (svc || missingServices.has(svcName)) {
        edges.push({
          id: `edge:${nodeId}->service/${svcName}`,
          from: nodeId,
          to: `service/${svcName}`,
          kind: 'flow',
          label: portLabel,
          broken,
        });
      }
    } else if (backend?.resource) {
      const kind = backend.resource.kind || 'Resource';
      const resName = backend.resource.name || 'unknown';
      details.push(`Resource backend: ${kind}/${resName}`);
    }

    return {
      node: {
        id: nodeId,
        type: 'ingress',
        column: 0,
        name: ingName,
        namespace,
        details,
        breakpoints,
        backend,
      },
      targetService,
    };
  }

  for (const ing of sortedIngresses) {
    const ingName = ing.metadata.name;
    const ruleSeen = new Map<string, number>();
    let createdAny = false;

    for (const rule of ing.spec?.rules ?? []) {
      const host = rule.host?.trim() || '*';
      const paths = rule.http?.paths ?? [];
      if (paths.length === 0) {
        const base = `ingress/${ingName}/${host}`;
        const count = (ruleSeen.get(base) ?? 0) + 1;
        ruleSeen.set(base, count);
        const nodeId = count === 1 ? base : `${base}~${count}`;
        ingressNodes.push(wireBackend(ing, nodeId, [host, 'No HTTP paths'], undefined));
        createdAny = true;
        continue;
      }

      for (const pathEntry of paths) {
        const path = pathEntry.path || '/';
        const portSuffix = pathEntry.backend?.service?.name
          ? `@${pathEntry.backend.service.name}:${formatBackendPortLabel(pathEntry.backend.service.port) ?? ''}`
          : '';
        const base = `ingress/${ingName}/${host}${path}${portSuffix}`;
        const count = (ruleSeen.get(base) ?? 0) + 1;
        ruleSeen.set(base, count);
        const nodeId = count === 1 ? base : `${base}~${count}`;
        const details = [`${host}${path}`];
        if (pathEntry.pathType) details.push(pathEntry.pathType);
        ingressNodes.push(wireBackend(ing, nodeId, details, pathEntry.backend));
        createdAny = true;
      }
    }

    if (ing.spec?.defaultBackend) {
      ingressNodes.push(
        wireBackend(ing, `ingress/${ingName}/default`, ['Default backend'], ing.spec.defaultBackend),
      );
      createdAny = true;
    }

    if (!createdAny) {
      ingressNodes.push(
        wireBackend(ing, `ingress/${ingName}`, ['No rules configured'], undefined),
      );
    }
  }

  // Final deterministic ordering of Service column: existing sorted + missing sorted
  const orderedServices: TopologyNode[] = [
    ...sortedServices.map((s) => serviceNodes.get(s.metadata.name)!),
    ...[...missingServices.values()].sort((a, b) => a.name.localeCompare(b.name)),
  ];
  const serviceOrder = new Map(orderedServices.map((n, idx) => [n.name, idx]));

  // Align Ingress rules with target Service order
  ingressNodes.sort((a, b) => {
    const orderA = a.targetService !== undefined ? (serviceOrder.get(a.targetService) ?? 9999) : 9999;
    const orderB = b.targetService !== undefined ? (serviceOrder.get(b.targetService) ?? 9999) : 9999;
    if (orderA !== orderB) return orderA - orderB;
    return a.node.id.localeCompare(b.node.id);
  });

  // 3. EndpointSlice nodes (column 2) and referenced Pod nodes (column 3)
  const sliceNodes: Array<{ node: TopologyNode; serviceName?: string }> = [];
  const podNodesMap = new Map<
    string,
    { node: TopologyNode; podObj?: PodObject; firstSliceOrder: number }
  >();

  const orderedSlices = [...sortedSlices].sort((a, b) => {
    const svcA = a.metadata.labels?.[SERVICE_NAME_LABEL];
    const svcB = b.metadata.labels?.[SERVICE_NAME_LABEL];
    const orderA = svcA !== undefined ? (serviceOrder.get(svcA) ?? 9999) : 9999;
    const orderB = svcB !== undefined ? (serviceOrder.get(svcB) ?? 9999) : 9999;
    if (orderA !== orderB) return orderA - orderB;
    return a.metadata.name.localeCompare(b.metadata.name);
  });

  orderedSlices.forEach((slice, sliceIdx) => {
    const sliceName = slice.metadata.name;
    const namespace = slice.metadata.namespace ?? '';
    const sliceId = `endpoints/${sliceName}`;
    const svcName = slice.metadata.labels?.[SERVICE_NAME_LABEL];

    if (svcName && serviceNodes.has(svcName)) {
      edges.push({
        id: `edge:service/${svcName}->${sliceId}`,
        from: `service/${svcName}`,
        to: sliceId,
        kind: 'flow',
      });
    }

    const entries = slice.endpoints ?? [];
    let readyAddrCount = 0;
    let totalAddrCount = 0;
    const externalAddresses: string[] = [];
    const seenPodIdsForSlice = new Set<string>();

    for (const ep of entries) {
      const ready = isEndpointReady(ep);
      const addresses = ep.addresses ?? [];
      totalAddrCount += addresses.length;
      if (ready) readyAddrCount += addresses.length;

      const reference = resolvePodReference(ep.targetRef, namespace, input.pods, (ns, name) =>
        podByNsName.get(`${ns}/${name}`),
      );
      if (reference) {
        const {
          id: podId, name: podName, namespace: refNamespace, uid: refUid,
          crossNamespace, uidMismatch, pod: matchedPod,
        } = reference;

        if (!podNodesMap.has(podId)) {
          const podDetails: string[] = [];
          if (matchedPod) {
            if (matchedPod.status?.podIP) podDetails.push(matchedPod.status.podIP);
            else if (addresses[0]) podDetails.push(addresses[0]);
            if (matchedPod.status?.phase) podDetails.push(matchedPod.status.phase);
          } else {
            if (addresses.length > 0) podDetails.push(addresses.join(', '));
            if (crossNamespace) {
              podDetails.push(`Namespace: ${refNamespace}`);
            } else if (uidMismatch) {
              podDetails.push(`Unverified UID (${refUid})`);
            } else if (refUid) {
              podDetails.push(`UID: ${refUid}`);
            }
          }

          podNodesMap.set(podId, {
            node: {
              id: podId,
              type: 'pod',
              column: 3,
              name: podName,
              namespace: refNamespace,
              details: podDetails,
              resolved: Boolean(matchedPod),
              uid: matchedPod?.metadata.uid ?? refUid,
              breakpoints: [],
              policies: [],
            },
            podObj: matchedPod,
            firstSliceOrder: sliceIdx,
          });
        }
        if (!seenPodIdsForSlice.has(podId)) {
          seenPodIdsForSlice.add(podId);
          edges.push({
            id: `edge:${sliceId}->${podId}`,
            from: sliceId,
            to: podId,
            kind: 'flow',
            ready,
          });
        }
      } else {
        for (const addr of addresses) {
          externalAddresses.push(`${addr} (${ready ? 'Ready' : 'Not ready'})`);
        }
      }
    }

    const details: string[] = [`${readyAddrCount}/${totalAddrCount} ready`];
    const ports = (slice.ports ?? [])
      .filter((p) => p.port !== undefined)
      .map((p) => `${p.port}/${p.protocol || 'TCP'}`);
    if (ports.length > 0) details.push(ports.join(', '));
    if (externalAddresses.length > 0) {
      details.push(`Addresses: ${externalAddresses.join(', ')}`);
    }

    sliceNodes.push({
      node: {
        id: sliceId,
        type: 'endpoints',
        column: 2,
        name: sliceName,
        namespace,
        details,
        breakpoints: [],
      },
      serviceName: svcName,
    });
  });

  const orderedPodEntries = [...podNodesMap.values()].sort((a, b) => {
    if (a.firstSliceOrder !== b.firstSliceOrder) return a.firstSliceOrder - b.firstSliceOrder;
    return a.node.id.localeCompare(b.node.id);
  });
  const orderedPods = orderedPodEntries.map((entry) => entry.node);

  // 4. NetworkPolicy nodes (column 4) & Pod policy annotations
  const sortedPolicies = [...input.networkPolicies.items].sort((a, b) =>
    a.metadata.name.localeCompare(b.metadata.name),
  );
  const policyNodes: TopologyNode[] = [];

  for (const policy of sortedPolicies) {
    const policyName = policy.metadata.name;
    const policyNs = policy.metadata.namespace ?? '';
    const policyId = `policy/${policyName}`;
    const directions = policyDirections(policy);
    policyNodes.push({
      id: policyId,
      type: 'policy',
      column: 4,
      name: policyName,
      namespace: policyNs,
      details: [directions.join(', '), formatSelector(policy.spec?.podSelector)],
      breakpoints: [],
    });

    if (input.pods.loaded) {
      for (const { node: podNode, podObj } of orderedPodEntries) {
        if (!podObj || !podNode.resolved) continue;
        if ((podObj.metadata.namespace ?? '') !== policyNs) continue;
        if (matchesSelector(policy.spec?.podSelector, podObj.metadata.labels)) {
          podNode.policies ??= [];
          podNode.policies.push(policyName);
          edges.push({
            id: `edge:${podNode.id}->${policyId}`,
            from: podNode.id,
            to: policyId,
            kind: 'policy',
          });
        }
      }
    }
  }

  return {
    nodes: [
      ...ingressNodes.map((entry) => entry.node),
      ...orderedServices,
      ...sliceNodes.map((entry) => entry.node),
      ...orderedPods,
      ...policyNodes,
    ],
    edges,
  };
}

/**
 * Computes all directed ancestors and descendants of `id`.
 * Never traverses undirectedly through shared downstream nodes (e.g. a shared Pod does not highlight unrelated Services).
 */
export function connected(
  topology: Topology,
  id: string,
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  if (!topology.nodes.some((n) => n.id === id)) {
    return { nodeIds, edgeIds };
  }

  const outgoing = new Map<string, TopologyEdge[]>();
  const incoming = new Map<string, TopologyEdge[]>();
  for (const edge of topology.edges) {
    const out = outgoing.get(edge.from);
    if (out) out.push(edge);
    else outgoing.set(edge.from, [edge]);

    const inc = incoming.get(edge.to);
    if (inc) inc.push(edge);
    else incoming.set(edge.to, [edge]);
  }

  nodeIds.add(id);

  // Walk descendants (forward)
  const forwardQueue = [id];
  const visitedForward = new Set<string>([id]);
  while (forwardQueue.length > 0) {
    const cur = forwardQueue.shift()!;
    for (const edge of outgoing.get(cur) ?? []) {
      edgeIds.add(edge.id);
      nodeIds.add(edge.to);
      if (!visitedForward.has(edge.to)) {
        visitedForward.add(edge.to);
        forwardQueue.push(edge.to);
      }
    }
  }

  // Walk ancestors (backward)
  const backwardQueue = [id];
  const visitedBackward = new Set<string>([id]);
  while (backwardQueue.length > 0) {
    const cur = backwardQueue.shift()!;
    for (const edge of incoming.get(cur) ?? []) {
      edgeIds.add(edge.id);
      nodeIds.add(edge.from);
      if (!visitedBackward.has(edge.from)) {
        visitedBackward.add(edge.from);
        backwardQueue.push(edge.from);
      }
    }
  }

  return { nodeIds, edgeIds };
}

export interface SimulatedRoute {
  status: HighlightedPath['status'];
  /** Ingress rule node, or a Pod that is drawn as a temporary source. */
  source: { nodeId: string } | { name: string; namespace: string };
  /** Absent when the source never sends traffic to the selected Service. */
  service?: string;
  sliceNames: string[];
  podId?: string;
  /** Policies that decide each end. Only those in the displayed project can be drawn. */
  sourcePolicies: { namespace: string; name: string }[];
  backendPolicies: { namespace: string; name: string }[];
}

/** Draws a simulated route on the topology. IDs that are not on the graph are left out. */
export function overlaySimulation(
  topology: Topology,
  route: SimulatedRoute,
): { topology: Topology; path: HighlightedPath } {
  const nodes = [...topology.nodes];
  const edges = [...topology.edges];
  const wantedNodes: string[] = [];
  const wantedLinks: Array<[string, string]> = [];
  const serviceId = route.service === undefined ? undefined : `service/${route.service}`;
  const policyIds = (refs: SimulatedRoute['sourcePolicies']) =>
    refs
      .filter((ref) => nodes.some((n) => n.type === 'policy' && n.name === ref.name && n.namespace === ref.namespace))
      .map((ref) => `policy/${ref.name}`);

  let sourceId: string;
  if ('nodeId' in route.source) {
    sourceId = route.source.nodeId;
  } else {
    const { name, namespace } = route.source;
    sourceId = `simulation/${namespace}/${name}`;
    nodes.push({
      id: sourceId, type: 'pod', column: -1, name, namespace,
      details: ['Simulation source', `Namespace: ${namespace}`],
      breakpoints: [], simulated: true,
    });
    const connect = (to: string, kind: TopologyEdge['kind']) => {
      edges.push({ id: `edge:${sourceId}->${to}`, from: sourceId, to, kind, label: 'Simulation' });
    };
    if (serviceId && nodes.some((n) => n.id === serviceId)) connect(serviceId, 'flow');
    for (const id of policyIds(route.sourcePolicies)) {
      connect(id, 'policy');
      wantedNodes.push(id);
      wantedLinks.push([sourceId, id]);
    }
  }
  wantedNodes.push(sourceId);
  if (serviceId) {
    wantedNodes.push(serviceId);
    wantedLinks.push([sourceId, serviceId]);
    for (const name of route.sliceNames) {
      const sliceId = `endpoints/${name}`;
      wantedNodes.push(sliceId);
      wantedLinks.push([serviceId, sliceId]);
      if (route.podId) wantedLinks.push([sliceId, route.podId]);
    }
    if (route.podId) {
      wantedNodes.push(route.podId);
      for (const id of policyIds(route.backendPolicies)) {
        wantedNodes.push(id);
        wantedLinks.push([route.podId, id]);
      }
    }
  }

  const present = new Set(nodes.map((n) => n.id));
  const links = new Set(wantedLinks.map(([from, to]) => JSON.stringify([from, to])));
  return {
    topology: { nodes, edges },
    path: {
      nodeIds: [...new Set(wantedNodes)].filter((id) => present.has(id)),
      edgeIds: edges.filter((e) => links.has(JSON.stringify([e.from, e.to]))).map((e) => e.id),
      status: route.status,
    },
  };
}
