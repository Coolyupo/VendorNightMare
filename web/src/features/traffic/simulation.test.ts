import { describe, expect, it } from 'vitest';
import type { PodObject } from '../workloads/data';
import type { EndpointSliceObject, LoadedResources, NetworkPolicyObject, NetworkPolicyRule, ServiceObject } from './resources';
import { CONTROLLER_HINT, requiredNamespaces, simulate, type SegmentId, type SimulationInput } from './simulation';

const loaded = <T,>(items: T[]): LoadedResources<T> => ({ loaded: true, items });
const denied: LoadedResources<never> = { loaded: false, items: [], reason: 'denied' };

function pod(name: string, namespace = 'app', extra: PodObject['spec'] = {}, labels: Record<string, string> = { app: name }): PodObject {
  return {
    metadata: { name, namespace, uid: `${namespace}-${name}`, labels },
    spec: { containers: [{ name: 'main', ports: [{ name: 'http', containerPort: 8080 }] }], ...extra },
    status: { phase: 'Running' },
  };
}
function policy(name: string, spec: NetworkPolicyObject['spec'], namespace = 'app'): NetworkPolicyObject {
  return { metadata: { name, namespace }, spec: { podSelector: {}, ...spec } };
}
const service: ServiceObject = {
  metadata: { name: 'web', namespace: 'app' },
  spec: { selector: { app: 'web' }, ports: [{ name: 'http', port: 80, targetPort: 8080 }] },
};
function slice(pods: PodObject[], extra: Partial<EndpointSliceObject> = {}, name = 'web-1'): EndpointSliceObject {
  return {
    metadata: { name, namespace: 'app', labels: { 'kubernetes.io/service-name': 'web' } },
    ports: [{ name: 'http', port: 8080, protocol: 'TCP' }],
    endpoints: pods.map(({ metadata }, i) => ({
      addresses: [`10.0.0.${i + 1}`], conditions: { ready: true },
      targetRef: { kind: 'Pod', name: metadata.name, namespace: metadata.namespace, uid: metadata.uid },
    })),
    ...extra,
  };
}

const web = pod('web');
const client = pod('client');
const remote = pod('client', 'other');
const namespace = (name: string, labels: Record<string, string>) => loaded([{ metadata: { name, labels } }]);

function input(policies: NetworkPolicyObject[] = [], overrides: Partial<SimulationInput> = {}, snapshot: Partial<SimulationInput['snapshot']> = {}): SimulationInput {
  return {
    snapshot: {
      ingresses: loaded([]), services: loaded([service]), endpointSlices: loaded([slice([web])]),
      pods: loaded([web, client]), networkPolicies: loaded(policies), ...snapshot,
    },
    source: { kind: 'pod', pod: client },
    sourcePolicies: loaded(policies),
    namespaces: { app: namespace('app', { team: 'app' }), other: namespace('other', { team: 'other' }) },
    service: 'web', port: { number: 80, name: 'http', protocol: 'TCP' },
    ...overrides,
  };
}
const fromRemote = { source: { kind: 'pod', pod: remote }, sourcePolicies: loaded<NetworkPolicyObject>([]) } as const;
const fromIngress = { source: { kind: 'ingress', backend: { service: { name: 'web', port: { number: 80 } } } } } as const;
const step = (value: SimulationInput, id: SegmentId, branch = 0) => simulate(value).branches[branch].segments.find((s) => s.id === id)!;
const allowIn = (...ingress: NetworkPolicyRule[]) => policy('allow-in', { podSelector: { matchLabels: { app: 'web' } }, policyTypes: ['Ingress'], ingress });

describe('NetworkPolicy semantics', () => {
  it('allows traffic when no policy selects a direction', () => {
    const result = simulate(input());
    expect(result.status).toBe('Allowed');
    expect(result.branches[0].segments.map((s) => [s.id, s.status])).toEqual(
      ['rule', 'service', 'endpoint', 'egress', 'ingress'].map((id) => [id, 'Allowed']),
    );
    const unrelated = [
      policy('other-pod', { podSelector: { matchLabels: { app: 'db' } } }),
      policy('other-namespace', { policyTypes: ['Ingress', 'Egress'] }, 'other'),
    ];
    expect(simulate(input(unrelated)).status).toBe('Allowed');
  });

  it('names the policy of a default-deny at the destination or the source', () => {
    const ingress = input([policy('deny-in', {})]);
    expect(simulate(ingress).status).toBe('Blocked');
    expect(step(ingress, 'ingress')).toMatchObject({ status: 'Blocked', policies: [{ namespace: 'app', name: 'deny-in' }] });
    expect(step(ingress, 'egress').status).toBe('Allowed');
    const egress = input([policy('deny-out', { policyTypes: ['Egress'] })]);
    expect(simulate(egress).status).toBe('Blocked');
    expect(step(egress, 'egress')).toMatchObject({ status: 'Blocked', policies: [{ name: 'deny-out' }] });
    expect(step(egress, 'ingress').status).toBe('Allowed');
  });

  it('defaults policy types, so egress rules isolate egress too', () => {
    const rules = [policy('implicit', { egress: [{ to: [{ podSelector: { matchLabels: { app: 'db' } } }] }] })];
    expect(step(input(rules), 'egress').status).toBe('Blocked');
    expect(step(input(rules), 'ingress').status).toBe('Blocked');
  });

  it('unions policies, rules and peers', () => {
    const allow = allowIn({ from: [{ podSelector: { matchLabels: { app: 'db' } } }, { podSelector: { matchLabels: { app: 'client' } } }] });
    expect(step(input([policy('deny-in', {}), allow]), 'ingress')).toMatchObject({ status: 'Allowed', policies: [{ name: 'allow-in' }] });
    expect(step(input([allowIn({ ports: [{ port: 1 }] }, {})]), 'ingress').status).toBe('Allowed');
    expect(step(input([allowIn({ from: [], ports: [] })]), 'ingress').status).toBe('Allowed');
    expect(step(input([allowIn()]), 'ingress').status).toBe('Blocked');
  });

  it('limits a Pod-only peer to the policy namespace', () => {
    const rule = allowIn({ from: [{ podSelector: { matchLabels: { app: 'client' } } }] });
    expect(step(input([rule]), 'ingress').status).toBe('Allowed');
    expect(step(input([rule], fromRemote), 'ingress').status).toBe('Blocked');
  });

  it('intersects both selectors of one peer and unions separate peers', () => {
    const podSelector = { matchLabels: { app: 'client' } }, namespaceSelector = { matchLabels: { team: 'other' } };
    const same = [allowIn({ from: [{ podSelector, namespaceSelector }] })];
    expect(step(input(same, fromRemote), 'ingress').status).toBe('Allowed');
    expect(step(input(same), 'ingress').status).toBe('Blocked');
    const wrongPod = { ...fromRemote, source: { kind: 'pod', pod: pod('job', 'other') } } as const;
    expect(step(input(same, wrongPod), 'ingress').status).toBe('Blocked');
    const separate = [allowIn({ from: [{ podSelector }, { namespaceSelector }] })];
    expect(step(input(separate), 'ingress').status).toBe('Allowed');
    expect(step(input(separate, wrongPod), 'ingress').status).toBe('Allowed');
  });

  it.each([
    ['exact port', { port: 8080 }, 'Allowed'],
    ['Service port instead of Pod port', { port: 80 }, 'Blocked'],
    ['range start', { port: 8080, endPort: 8090 }, 'Allowed'],
    ['range end', { port: 8000, endPort: 8080 }, 'Allowed'],
    ['range below', { port: 8000, endPort: 8079 }, 'Blocked'],
    ['range above', { port: 8081, endPort: 8090 }, 'Blocked'],
    ['named port', { port: 'http' }, 'Allowed'],
    ['unknown named port', { port: 'admin' }, 'Blocked'],
    ['named port of another protocol', { port: 'http', protocol: 'UDP' }, 'Blocked'],
    ['protocol only', { protocol: 'TCP' }, 'Allowed'],
    ['UDP', { port: 8080, protocol: 'UDP' }, 'Blocked'],
    ['SCTP', { port: 8080, protocol: 'SCTP' }, 'Blocked'],
  ])('matches policy ports: %s', (_name, port, status) => {
    expect(step(input([allowIn({ ports: [port] })]), 'ingress').status).toBe(status);
    expect(step(input([policy('out', { policyTypes: ['Egress'], egress: [{ ports: [port] }] })]), 'egress').status).toBe(status);
  });

  it.each(['UDP', 'SCTP'])('evaluates a %s Service with its own protocol', (protocol) => {
    const extra = {
      services: loaded([{ ...service, spec: { ...service.spec, ports: [{ port: 53, protocol }, { port: 53, protocol: 'TCP' }] } }]),
      endpointSlices: loaded([slice([web], { ports: [{ port: 5353, protocol }] })]),
    };
    const value = (port: object) => input([allowIn({ ports: [port] })], { port: { number: 53, protocol } }, extra);
    expect(step(value({ port: 5353, protocol }), 'ingress').status).toBe('Allowed');
    expect(step(value({ port: 5353 }), 'ingress').status).toBe('Blocked');
  });

  it('resolves named ports on the destination, including sidecars but not ordinary init containers', () => {
    const rule = [allowIn({ ports: [{ port: 'proxy' }] })];
    const target = (restartPolicy?: string) => pod('web', 'app', {
      containers: [{ name: 'main' }], initContainers: [{ name: 'proxy', restartPolicy, ports: [{ name: 'proxy', containerPort: 8080 }] }],
    });
    expect(step(input(rule, {}, { pods: loaded([target('Always')]) }), 'ingress').status).toBe('Allowed');
    expect(step(input(rule, {}, { pods: loaded([target()]) }), 'ingress').status).toBe('Blocked');
    const source = pod('client', 'app', { containers: [{ name: 'main', ports: [{ name: 'proxy', containerPort: 8080 }] }] });
    const onlyOnSource = input([policy('out', { policyTypes: ['Egress'], egress: [{ ports: [{ port: 'proxy' }] }] })], { source: { kind: 'pod', pod: source } });
    expect(step(onlyOnSource, 'egress').status).toBe('Blocked');
  });

  it('never blocks a Pod from itself', () => {
    expect(simulate(input([policy('deny', { policyTypes: ['Ingress', 'Egress'] })], { source: { kind: 'pod', pod: web } })).status).toBe('Allowed');
  });
});

describe('Undetermined results', () => {
  it('reports missing permissions, and separates them from an empty list', () => {
    expect(step(input([], {}, { networkPolicies: denied }), 'ingress')).toMatchObject({
      status: 'Undetermined', reason: 'You do not have permission to read NetworkPolicies in app.',
    });
    expect(step(input([], { ...fromRemote, sourcePolicies: denied }), 'egress')).toMatchObject({
      status: 'Undetermined', reason: 'You do not have permission to read NetworkPolicies in other.',
    });
    expect(step(input([], {}, { endpointSlices: denied }), 'endpoint').status).toBe('Undetermined');
    expect(step(input([], {}, { endpointSlices: loaded([]) }), 'endpoint').status).toBe('Blocked');
    expect(step(input([], {}, { services: denied }), 'service').status).toBe('Undetermined');
    expect(step(input([], {}, { pods: denied }), 'endpoint').reason).toContain('permission to read Pods in app');
    expect(step(input([], {}, { networkPolicies: { loaded: false, items: [], reason: 'failed' } }), 'ingress').reason).toMatch(/^Could not read/);
  });

  it('needs namespace labels only when a selector can depend on them', () => {
    const selector = { namespaceSelector: { matchLabels: { team: 'other' } } };
    const unread = { ...fromRemote, namespaces: { other: denied } };
    const value = input([allowIn({ from: [selector] })], unread);
    expect(step(value, 'ingress')).toMatchObject({ status: 'Undetermined', policies: [{ name: 'allow-in' }] });
    expect(step(value, 'ingress').reason).toContain('permission to read the labels of namespace other');
    expect(requiredNamespaces(value)).toEqual(['other']);
    expect(step(input([allowIn({ from: [selector] }, { from: [{ namespaceSelector: {} }] })], unread), 'ingress').status).toBe('Allowed');
    for (const rule of [{ from: [selector], ports: [{ port: 1 }] }, { from: [{ ...selector, podSelector: { matchLabels: { app: 'db' } } }] }, { from: [{ namespaceSelector: {} }] }]) {
      expect(requiredNamespaces(input([allowIn(rule)], unread))).toEqual([]);
    }
  });

  it('does not decide for Pods that use hostNetwork', () => {
    const host = pod('client', 'app', { hostNetwork: true });
    const value = (policies: NetworkPolicyObject[]) => input(policies, { source: { kind: 'pod', pod: host } });
    expect(step(value([]), 'egress')).toMatchObject({ status: 'Undetermined', reason: expect.stringContaining('hostNetwork') });
    expect(step(value([]), 'ingress').status).toBe('Allowed');
    expect(step(value([allowIn({})]), 'ingress').status).toBe('Allowed');
    expect(step(value([policy('deny-in', {})]), 'ingress')).toMatchObject({ status: 'Undetermined', reason: expect.stringContaining('hostNetwork') });
    const hostWeb = pod('web', 'app', { hostNetwork: true });
    expect(step(input([], {}, { pods: loaded([hostWeb]) }), 'ingress').status).toBe('Undetermined');
  });

  it('does not decide when only an ipBlock could allow the traffic', () => {
    const ipBlock = { cidr: '10.0.0.0/8' };
    expect(step(input([allowIn({ from: [{ ipBlock }] })]), 'ingress')).toMatchObject({ status: 'Undetermined', reason: expect.stringContaining('ipBlock') });
    expect(step(input([policy('out', { policyTypes: ['Egress'], egress: [{ to: [{ ipBlock }] }] })]), 'egress').status).toBe('Undetermined');
    expect(step(input([allowIn({ from: [{ ipBlock }], ports: [{ port: 1 }] })]), 'ingress').status).toBe('Blocked');
    expect(step(input([allowIn({ from: [{ ipBlock }] }, { from: [{ podSelector: {} }] })]), 'ingress').status).toBe('Allowed');
  });

  it('suggests the controller Pod when an Ingress source depends on it', () => {
    for (const peer of [{ podSelector: {} }, { namespaceSelector: { matchLabels: { team: 'ingress' } } }]) {
      expect(step(input([allowIn({ from: [peer] })], fromIngress), 'ingress')).toMatchObject({
        status: 'Undetermined', hint: CONTROLLER_HINT, reason: expect.stringContaining('ingress controller'),
      });
    }
    expect(step(input([], fromIngress), 'ingress').status).toBe('Allowed');
    expect(step(input([allowIn({})], fromIngress), 'ingress').status).toBe('Allowed');
    expect(step(input([], fromIngress), 'egress')).toMatchObject({ status: 'Undetermined', hint: CONTROLLER_HINT });
    expect(simulate(input([policy('deny-in', {})], fromIngress)).status).toBe('Blocked');
  });
});

describe('Route to the backend', () => {
  it.each([
    ['another Service', { service: { name: 'api', port: { number: 80 } } }, 'Blocked'],
    ['another port', { service: { name: 'web', port: { number: 81 } } }, 'Blocked'],
    ['a named port', { service: { name: 'web', port: { name: 'http' } } }, 'Allowed'],
    ['a resource backend', { resource: { kind: 'Bucket', name: 'files' } }, 'Undetermined'],
  ])('checks a rule that uses %s', (_name, backend, status) => {
    const result = simulate(input([], { source: { kind: 'ingress', backend } }));
    expect(result.branches[0].segments[0].status).toBe(status);
    if (status === 'Blocked') {
      expect(result.status).toBe('Blocked');
      expect(result.branches[0].segments.slice(1).every((s) => s.status === 'Undetermined' && s.reason.startsWith('Not evaluated'))).toBe(true);
    }
  });

  it('reports a missing Service, a missing port and an external name', () => {
    const rule = (name: string, number: number) => ({ source: { kind: 'ingress', backend: { service: { name, port: { number } } } }, service: name, port: { number } }) as const;
    expect(step(input([], rule('gone', 80)), 'service')).toMatchObject({ status: 'Blocked', reason: 'Service gone does not exist.' });
    expect(step(input([], rule('web', 9090)), 'rule').status).toBe('Allowed');
    expect(step(input([], rule('web', 9090)), 'service').reason).toContain('does not expose port 9090');
    const external = loaded([{ ...service, spec: { type: 'ExternalName', externalName: 'example.com' } }]);
    expect(step(input([], { port: {} }, { services: external }), 'service').status).toBe('Undetermined');
    expect(simulate(input([policy('deny-out', { policyTypes: ['Egress'] })], { port: {} }, { services: external })).status).toBe('Blocked');
  });

  it('explains why there is no endpoint', () => {
    const notReady = slice([web]);
    notReady.endpoints![0].conditions = { ready: false };
    expect(step(input([], {}, { endpointSlices: loaded([notReady]) }), 'endpoint').reason).toContain('no ready endpoints');
    expect(step(input([], {}, { endpointSlices: loaded([]), pods: loaded([client]) }), 'endpoint').reason).toContain('matches no active Pods');
    expect(step(input([], {}, { endpointSlices: loaded([slice([web], { ports: [{ name: 'metrics', port: 9090 }] })]) }), 'endpoint').reason).toContain('serves port http/TCP');
    expect(step(input([], {}, { endpointSlices: loaded([slice([web], { ports: [{ name: 'http', port: 8080, protocol: 'UDP' }] })]) }), 'endpoint').status).toBe('Blocked');
  });

  it('uses the slice port that belongs to the selected Service port', () => {
    const services = loaded([{ ...service, spec: { ...service.spec, ports: [{ name: 'http', port: 80 }, { name: 'admin', port: 81 }] } }]);
    const endpointSlices = loaded([slice([web], { ports: [{ name: 'http', port: 8080 }, { name: 'admin', port: 9000 }] })]);
    const value = (name: string, number: number) => input([allowIn({ ports: [{ port: 9000 }] })], { port: { name, number, protocol: 'TCP' } }, { services, endpointSlices });
    expect(step(value('admin', 81), 'ingress').status).toBe('Allowed');
    expect(step(value('http', 80), 'ingress').status).toBe('Blocked');
  });

  it('does not trust a recreated Pod or one from another namespace', () => {
    const recreated = { ...web, metadata: { ...web.metadata, uid: 'new' } };
    const result = simulate(input([], {}, { pods: loaded([recreated]) }));
    expect(result.status).toBe('Undetermined');
    expect(result.branches[0].segments[2].reason).toContain('could not be verified');
    const foreign = pod('web', 'other');
    expect(step(input([], {}, { endpointSlices: loaded([slice([foreign])]), pods: loaded([web, foreign]) }), 'endpoint').status).toBe('Undetermined');
    const external = slice([], { endpoints: [{ addresses: ['192.0.2.1'] }] });
    expect(step(input([], {}, { endpointSlices: loaded([external]) }), 'endpoint').reason).toContain('does not refer to a Pod');
    expect(simulate(input([policy('deny-out', { policyTypes: ['Egress'] })], {}, { endpointSlices: loaded([external]) })).status).toBe('Blocked');
  });

  it('keeps every backend and does not pick one when they differ', () => {
    const canary = pod('canary', 'app', {}, { app: 'web', track: 'canary' });
    const extra = { pods: loaded([web, canary, client]), endpointSlices: loaded([slice([web, canary]), slice([web], {}, 'web-ipv6')]) };
    const result = simulate(input([policy('deny-canary', { podSelector: { matchLabels: { track: 'canary' } } })], {}, extra));
    expect(result.status).toBe('Undetermined');
    expect(result.summary).toContain('1 Blocked, 1 Allowed');
    expect(result.branches.map((b) => [b.label, b.status, b.sliceNames])).toEqual([
      ['canary:8080', 'Blocked', ['web-1']], ['web:8080', 'Allowed', ['web-1', 'web-ipv6']],
    ]);
    expect(simulate(input([policy('deny-in', {})], {}, extra)).status).toBe('Blocked');
  });
});
