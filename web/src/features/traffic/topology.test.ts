import { describe, expect, it } from 'vitest';
import type { TrafficSnapshot } from './resources';
import { buildTopology, connected, matchesSelector, overlaySimulation, policyDirections, type SimulatedRoute } from './topology';

function loaded<T>(items: T[]) {
  return { loaded: true, items };
}

function unloaded<T>() {
  return { loaded: false, items: [] as T[] };
}

describe('matchesSelector and policyDirections', () => {
  it('supports empty selector, matchLabels, and all matchExpressions operators', () => {
    expect(matchesSelector(undefined, { app: 'web' })).toBe(true);
    expect(matchesSelector({}, { app: 'web' })).toBe(true);
    expect(matchesSelector({}, undefined)).toBe(true);
    expect(matchesSelector({ matchLabels: { app: 'web', tier: 'fe' } }, { app: 'web', tier: 'fe' })).toBe(true);
    expect(matchesSelector({ matchLabels: { app: 'web', tier: 'fe' } }, { app: 'web' })).toBe(false);

    expect(
      matchesSelector(
        {
          matchExpressions: [
            { key: 'app', operator: 'In', values: ['web', 'api'] },
            { key: 'env', operator: 'NotIn', values: ['prod'] },
            { key: 'tier', operator: 'Exists' },
            { key: 'legacy', operator: 'DoesNotExist' },
          ],
        },
        { app: 'web', env: 'dev', tier: 'frontend' },
      ),
    ).toBe(true);

    expect(
      matchesSelector(
        { matchExpressions: [{ key: 'env', operator: 'NotIn', values: ['dev'] }] },
        { env: 'dev' },
      ),
    ).toBe(false);
    expect(
      matchesSelector(
        { matchExpressions: [{ key: 'env', operator: 'NotIn', values: ['dev'] }] },
        {},
      ),
    ).toBe(true);
    expect(
      matchesSelector(
        { matchExpressions: [{ key: 'tier', operator: 'Exists' }] },
        {},
      ),
    ).toBe(false);
    expect(
      matchesSelector(
        { matchExpressions: [{ key: 'legacy', operator: 'DoesNotExist' }] },
        { legacy: '1' },
      ),
    ).toBe(false);
  });

  it('derives NetworkPolicy directions when policyTypes is omitted or explicit', () => {
    expect(policyDirections({ metadata: { name: 'a' }, spec: {} })).toEqual(['Ingress']);
    expect(policyDirections({ metadata: { name: 'b' }, spec: { egress: [{}] } })).toEqual([
      'Ingress',
      'Egress',
    ]);
    expect(policyDirections({ metadata: { name: 'c' }, spec: { policyTypes: ['Egress'] } })).toEqual([
      'Egress',
    ]);
  });
});

describe('buildTopology', () => {
  it('connects complete Ingress -> Service -> EndpointSlice -> Pod chain and attaches matching NetworkPolicies', () => {
    const snapshot: TrafficSnapshot = {
      ingresses: loaded([
        {
          metadata: { name: 'web-ing', namespace: 'team-a' },
          spec: {
            rules: [
              {
                host: 'web.example.com',
                http: {
                  paths: [
                    {
                      path: '/',
                      pathType: 'Prefix',
                      backend: { service: { name: 'web', port: { name: 'http' } } },
                    },
                  ],
                },
              },
            ],
          },
        },
      ]),
      services: loaded([
        {
          metadata: { name: 'web', namespace: 'team-a' },
          spec: {
            type: 'ClusterIP',
            selector: { app: 'web' },
            ports: [{ name: 'http', port: 80, targetPort: 8080, protocol: 'TCP' }],
          },
        },
      ]),
      endpointSlices: loaded([
        {
          metadata: {
            name: 'web-abc',
            namespace: 'team-a',
            labels: { 'kubernetes.io/service-name': 'web' },
          },
          ports: [{ name: 'http', port: 8080, protocol: 'TCP' }],
          endpoints: [
            {
              addresses: ['10.0.0.10'],
              // conditions.ready omitted -> treated as ready per Kubernetes spec
              targetRef: { kind: 'Pod', name: 'web-0', namespace: 'team-a' },
            },
          ],
        },
      ]),
      pods: loaded([
        {
          metadata: { name: 'web-0', namespace: 'team-a', labels: { app: 'web' } },
          status: { phase: 'Running', podIP: '10.0.0.10' },
        },
      ]),
      networkPolicies: loaded([
        {
          metadata: { name: 'allow-web', namespace: 'team-a' },
          spec: { podSelector: { matchLabels: { app: 'web' } }, policyTypes: ['Ingress'] },
        },
        {
          metadata: { name: 'allow-db', namespace: 'team-a' },
          spec: { podSelector: { matchLabels: { app: 'db' } }, policyTypes: ['Ingress'] },
        },
      ]),
    };

    const topology = buildTopology(snapshot);
    const ing = topology.nodes.find((n) => n.type === 'ingress')!;
    const svc = topology.nodes.find((n) => n.id === 'service/web')!;
    const eps = topology.nodes.find((n) => n.id === 'endpoints/web-abc')!;
    const pod = topology.nodes.find((n) => n.id === 'pod/web-0')!;

    expect(ing.breakpoints).toEqual([]);
    expect(svc.breakpoints).toEqual([]);
    expect(eps.details[0]).toBe('1/1 ready');
    expect(pod.policies).toEqual(['allow-web']);

    expect(topology.edges).toContainEqual(
      expect.objectContaining({ from: ing.id, to: 'service/web', label: 'http', broken: false }),
    );
    expect(topology.edges).toContainEqual(
      expect.objectContaining({ from: 'service/web', to: 'endpoints/web-abc', kind: 'flow' }),
    );
    expect(topology.edges).toContainEqual(
      expect.objectContaining({ from: 'endpoints/web-abc', to: 'pod/web-0', ready: true }),
    );
    expect(topology.edges).toContainEqual(
      expect.objectContaining({ from: 'pod/web-0', to: 'policy/allow-web', kind: 'policy' }),
    );
  });

  it('detects all four breakpoint kinds without duplicating no-ready-endpoints on no-matching-pods and respects ExternalName/selectorless/unloaded data', () => {
    const snapshot: TrafficSnapshot = {
      ingresses: loaded([
        {
          metadata: { name: 'broken-ing', namespace: 'team-a' },
          spec: {
            rules: [
              {
                // Empty host displays '*'
                http: {
                  paths: [
                    {
                      path: '/missing',
                      backend: { service: { name: 'ghost', port: { number: 80 } } },
                    },
                    {
                      path: '/bad-port',
                      backend: { service: { name: 'unready-svc', port: { number: 9999 } } },
                    },
                    {
                      path: '/resource',
                      backend: { resource: { kind: 'StorageBucket', name: 'assets' } },
                    },
                  ],
                },
              },
            ],
            defaultBackend: { service: { name: 'ghost', port: { number: 80 } } },
          },
        },
      ]),
      services: loaded([
        {
          metadata: { name: 'orphan-svc', namespace: 'team-a' },
          spec: { selector: { app: 'missing' }, ports: [{ port: 80 }] },
        },
        {
          metadata: { name: 'unready-svc', namespace: 'team-a' },
          spec: { selector: { app: 'unready' }, ports: [{ port: 80 }] },
        },
        {
          metadata: { name: 'ext-svc', namespace: 'team-a' },
          spec: { type: 'ExternalName', externalName: 'api.example.org' },
        },
        {
          metadata: { name: 'manual-svc', namespace: 'team-a' },
          spec: { ports: [{ port: 80 }] },
        },
      ]),
      endpointSlices: loaded([
        {
          metadata: {
            name: 'unready-slice-1',
            namespace: 'team-a',
            labels: { 'kubernetes.io/service-name': 'unready-svc' },
          },
          endpoints: [
            { addresses: ['10.0.0.2'], conditions: { ready: false }, targetRef: { kind: 'Pod', name: 'unready-0' } },
          ],
        },
        {
          metadata: {
            name: 'manual-slice',
            namespace: 'team-a',
            labels: { 'kubernetes.io/service-name': 'manual-svc' },
          },
          endpoints: [{ addresses: ['192.0.2.5'], conditions: { ready: true } }],
        },
      ]),
      pods: loaded([
        {
          metadata: { name: 'unready-0', namespace: 'team-a', labels: { app: 'unready' } },
          status: { phase: 'Running' },
        },
        {
          // Succeeded pod must NOT satisfy orphan-svc selector
          metadata: { name: 'done-0', namespace: 'team-a', labels: { app: 'missing' } },
          status: { phase: 'Succeeded' },
        },
      ]),
      networkPolicies: loaded([]),
    };

    const topology = buildTopology(snapshot);

    // 1. Missing service
    const ghostSvc = topology.nodes.find((n) => n.id === 'service/ghost');
    expect(ghostSvc?.missing).toBe(true);
    expect(ghostSvc?.breakpoints.map((b) => b.kind)).toEqual(['service-missing']);
    const missingRule = topology.nodes.find((n) => n.details.includes('*/missing'));
    expect(missingRule?.breakpoints.map((b) => b.kind)).toEqual(['service-missing']);

    // 2. Missing port
    const badPortRule = topology.nodes.find((n) => n.details.includes('*/bad-port'));
    expect(badPortRule?.breakpoints.map((b) => b.kind)).toEqual(['port-missing']);
    expect(
      topology.edges.find((e) => e.from === badPortRule?.id && e.to === 'service/unready-svc')?.broken,
    ).toBe(true);

    // Resource backend has no breakpoint
    const resourceRule = topology.nodes.find((n) => n.details.includes('*/resource'));
    expect(resourceRule?.breakpoints).toEqual([]);
    expect(resourceRule?.details.some((d) => d.includes('StorageBucket/assets'))).toBe(true);

    // 3. No matching active pods (and NOT duplicated with no-ready-endpoints)
    const orphanSvc = topology.nodes.find((n) => n.id === 'service/orphan-svc');
    expect(orphanSvc?.breakpoints.map((b) => b.kind)).toEqual(['no-matching-pods']);

    // 4. No ready endpoints
    const unreadySvc = topology.nodes.find((n) => n.id === 'service/unready-svc');
    expect(unreadySvc?.breakpoints.map((b) => b.kind)).toEqual(['no-ready-endpoints']);

    // ExternalName & selectorless with ready manual IP have no breakpoints
    expect(topology.nodes.find((n) => n.id === 'service/ext-svc')?.breakpoints).toEqual([]);
    expect(topology.nodes.find((n) => n.id === 'service/manual-svc')?.breakpoints).toEqual([]);
    expect(
      topology.nodes.find((n) => n.id === 'endpoints/manual-slice')?.details.some((d) => d.includes('192.0.2.5')),
    ).toBe(true);

    // Unloaded slices/pods do not trigger false breakpoints
    const partial = buildTopology({
      ingresses: loaded(snapshot.ingresses.items),
      services: loaded(snapshot.services.items),
      endpointSlices: unloaded(),
      pods: unloaded(),
      networkPolicies: loaded([]),
    });
    expect(partial.nodes.find((n) => n.id === 'service/orphan-svc')?.breakpoints).toEqual([]);
    expect(partial.nodes.find((n) => n.id === 'service/unready-svc')?.breakpoints).toEqual([]);
  });

  it('highlights only directed ancestors and descendants, not sibling Services sharing a Pod', () => {
    const topology = buildTopology({
      ingresses: loaded([
        {
          metadata: { name: 'ing-a', namespace: 'team-a' },
          spec: {
            rules: [
              { host: 'a.example', http: { paths: [{ path: '/', backend: { service: { name: 'svc-a', port: { number: 80 } } } }] } },
            ],
          },
        },
        {
          metadata: { name: 'ing-b', namespace: 'team-a' },
          spec: {
            rules: [
              { host: 'b.example', http: { paths: [{ path: '/', backend: { service: { name: 'svc-b', port: { number: 80 } } } }] } },
            ],
          },
        },
      ]),
      services: loaded([
        { metadata: { name: 'svc-a', namespace: 'team-a' }, spec: { selector: { app: 'shared' }, ports: [{ port: 80 }] } },
        { metadata: { name: 'svc-b', namespace: 'team-a' }, spec: { selector: { app: 'shared' }, ports: [{ port: 80 }] } },
      ]),
      endpointSlices: loaded([
        {
          metadata: { name: 'eps-a', namespace: 'team-a', labels: { 'kubernetes.io/service-name': 'svc-a' } },
          endpoints: [{ addresses: ['10.0.0.1'], targetRef: { kind: 'Pod', name: 'shared-pod' } }],
        },
        {
          metadata: { name: 'eps-b', namespace: 'team-a', labels: { 'kubernetes.io/service-name': 'svc-b' } },
          endpoints: [{ addresses: ['10.0.0.1'], targetRef: { kind: 'Pod', name: 'shared-pod' } }],
        },
      ]),
      pods: loaded([
        { metadata: { name: 'shared-pod', namespace: 'team-a', labels: { app: 'shared' } }, status: { phase: 'Running' } },
      ]),
      networkPolicies: loaded([
        { metadata: { name: 'np-all', namespace: 'team-a' }, spec: { podSelector: {} } },
      ]),
    });

    const fromSvcA = connected(topology, 'service/svc-a');
    expect(fromSvcA.nodeIds.has('service/svc-a')).toBe(true);
    expect(fromSvcA.nodeIds.has('endpoints/eps-a')).toBe(true);
    expect(fromSvcA.nodeIds.has('pod/shared-pod')).toBe(true);
    expect(fromSvcA.nodeIds.has('policy/np-all')).toBe(true);
    expect(fromSvcA.nodeIds.has('service/svc-b')).toBe(false);
    expect(fromSvcA.nodeIds.has('endpoints/eps-b')).toBe(false);

    // Selecting policy highlights its pod and all upstream services/ingresses
    const fromPolicy = connected(topology, 'policy/np-all');
    expect(fromPolicy.nodeIds.has('pod/shared-pod')).toBe(true);
    expect(fromPolicy.nodeIds.has('service/svc-a')).toBe(true);
    expect(fromPolicy.nodeIds.has('service/svc-b')).toBe(true);
  });

  it('does not mismatch cross-namespace same-name Pods or same-namespace stale-UID Pods', () => {
    const topology = buildTopology({
      ingresses: loaded([]),
      services: loaded([
        { metadata: { name: 'cross-svc', namespace: 'team-a' }, spec: { ports: [{ port: 80 }] } },
        { metadata: { name: 'stale-svc', namespace: 'team-a' }, spec: { ports: [{ port: 80 }] } },
        { metadata: { name: 'live-svc', namespace: 'team-a' }, spec: { ports: [{ port: 80 }] } },
      ]),
      endpointSlices: loaded([
        {
          metadata: {
            name: 'cross-slice',
            namespace: 'team-a',
            labels: { 'kubernetes.io/service-name': 'cross-svc' },
          },
          endpoints: [
            {
              addresses: ['10.0.2.8'],
              targetRef: { kind: 'Pod', name: 'web', namespace: 'team-b', uid: 'uid-team-b' },
            },
          ],
        },
        {
          metadata: {
            name: 'stale-slice',
            namespace: 'team-a',
            labels: { 'kubernetes.io/service-name': 'stale-svc' },
          },
          endpoints: [
            {
              addresses: ['10.0.1.99'],
              targetRef: { kind: 'Pod', name: 'web', namespace: 'team-a', uid: 'uid-old' },
            },
          ],
        },
        {
          metadata: {
            name: 'live-slice',
            namespace: 'team-a',
            labels: { 'kubernetes.io/service-name': 'live-svc' },
          },
          endpoints: [
            {
              addresses: ['10.0.1.7'],
              targetRef: { kind: 'Pod', name: 'web', namespace: 'team-a', uid: 'uid-live' },
            },
          ],
        },
      ]),
      pods: loaded([
        {
          metadata: {
            name: 'web',
            namespace: 'team-a',
            uid: 'uid-live',
            labels: { app: 'web' },
          },
          status: { phase: 'Running', podIP: '10.0.1.7' },
        },
      ]),
      networkPolicies: loaded([
        {
          metadata: { name: 'allow-web', namespace: 'team-a' },
          spec: { podSelector: { matchLabels: { app: 'web' } }, policyTypes: ['Ingress'] },
        },
      ]),
    });

    const crossPod = topology.nodes.find((n) => n.id === 'pod/team-b/web@uid-team-b');
    expect(crossPod).toBeTruthy();
    expect(crossPod?.namespace).toBe('team-b');
    expect(crossPod?.resolved).toBe(false);
    expect(crossPod?.details).toContain('10.0.2.8');
    expect(crossPod?.details).not.toContain('10.0.1.7');
    expect(crossPod?.details).not.toContain('Running');
    expect(crossPod?.policies).toEqual([]);
    expect(topology.edges.some((e) => e.from === crossPod?.id && e.kind === 'policy')).toBe(false);

    const stalePod = topology.nodes.find((n) => n.id === 'pod/web@uid-old');
    expect(stalePod).toBeTruthy();
    expect(stalePod?.namespace).toBe('team-a');
    expect(stalePod?.resolved).toBe(false);
    expect(stalePod?.details).toContain('10.0.1.99');
    expect(stalePod?.details).not.toContain('10.0.1.7');
    expect(stalePod?.policies).toEqual([]);
    expect(topology.edges.some((e) => e.from === stalePod?.id && e.kind === 'policy')).toBe(false);

    const livePod = topology.nodes.find((n) => n.id === 'pod/web');
    expect(livePod).toBeTruthy();
    expect(livePod?.resolved).toBe(true);
    expect(livePod?.uid).toBe('uid-live');
    expect(livePod?.details).toContain('10.0.1.7');
    expect(livePod?.policies).toEqual(['allow-web']);
    expect(
      topology.edges.some((e) => e.from === 'pod/web' && e.to === 'policy/allow-web' && e.kind === 'policy'),
    ).toBe(true);
  });
});

describe('overlaySimulation', () => {
  const meta = (name: string, extra = {}) => ({ name, namespace: 'app', ...extra });
  const topology = buildTopology({
    ingresses: loaded([{ metadata: meta('site'), spec: { defaultBackend: { service: { name: 'web', port: { number: 80 } } } } }]),
    services: loaded(['web', 'api'].map((name) => ({ metadata: meta(name), spec: { ports: [{ port: 80 }] } }))),
    endpointSlices: loaded([{
      metadata: meta('web-1', { labels: { 'kubernetes.io/service-name': 'web' } }),
      endpoints: ['a', 'b'].map((name) => ({ addresses: ['10.0.0.1'], targetRef: { kind: 'Pod', name } })),
    }]),
    pods: loaded(['a', 'b'].map((name) => ({ metadata: meta(name), status: { phase: 'Running' } }))),
    networkPolicies: loaded([{ metadata: meta('deny'), spec: {} }, { metadata: meta('extra'), spec: {} }]),
  });
  const base: SimulatedRoute = {
    status: 'Blocked', source: { nodeId: 'ingress/site/default' }, service: 'web', sliceNames: ['web-1'], podId: 'pod/a',
    sourcePolicies: [], backendPolicies: [{ namespace: 'app', name: 'deny' }],
  };

  it('keeps the structured backend of an Ingress rule', () => {
    expect(topology.nodes.find((n) => n.id === 'ingress/site/default')?.backend?.service).toEqual({ name: 'web', port: { number: 80 } });
  });

  it('marks one backend and its deciding policy without changing the graph', () => {
    const result = overlaySimulation(topology, base);
    expect(result.topology).toEqual(topology);
    expect(result.path.status).toBe('Blocked');
    expect([...result.path.nodeIds].sort()).toEqual(['endpoints/web-1', 'ingress/site/default', 'pod/a', 'policy/deny', 'service/web']);
    expect([...result.path.edgeIds].sort()).toEqual([
      'edge:endpoints/web-1->pod/a', 'edge:ingress/site/default->service/web', 'edge:pod/a->policy/deny', 'edge:service/web->endpoints/web-1',
    ]);
  });

  it('adds a labelled source Pod and ignores same-name policies of another namespace', () => {
    const result = overlaySimulation(topology, {
      ...base, source: { namespace: 'other', name: 'a' }, sourcePolicies: [{ namespace: 'other', name: 'deny' }], backendPolicies: [],
    });
    const added = result.topology.nodes.filter((n) => !topology.nodes.includes(n));
    expect(added).toMatchObject([{ id: 'simulation/other/a', column: -1, simulated: true }]);
    expect(result.topology.edges.filter((e) => !topology.edges.includes(e))).toMatchObject([{ to: 'service/web', label: 'Simulation' }]);
    expect(result.path.nodeIds).not.toContain('policy/deny');
    expect(topology.nodes.some((n) => n.simulated)).toBe(false);
  });

  it('stops at the breakpoint', () => {
    expect(overlaySimulation(topology, { ...base, service: undefined, sliceNames: [], podId: undefined, backendPolicies: [] }).path)
      .toEqual({ nodeIds: ['ingress/site/default'], edgeIds: [], status: 'Blocked' });
    expect(overlaySimulation(topology, { ...base, sliceNames: [], podId: undefined, backendPolicies: [] }).path.nodeIds)
      .toEqual(['ingress/site/default', 'service/web']);
  });
});
