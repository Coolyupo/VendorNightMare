import { describe, expect, it } from 'vitest';
import {
  computeClusterCapacity,
  computeClusterHealth,
  computeCoreServices,
  computePodEffectiveRequests,
  computeProjectSummary,
  computeServiceStatus,
  type CoreNamespaceWorkloads,
  type K8sNode,
  type K8sPod,
} from './data';

const emptyNsWorkloads = (): CoreNamespaceWorkloads => ({
  deployments: [],
  statefulSets: [],
  daemonSets: [],
  replicaSets: [],
});

describe('computeCoreServices and computeClusterHealth', () => {
  it('evaluates Healthy, Degraded, Down, Scaled to zero, and Unknown correctly', () => {
    expect(computeServiceStatus(2, 2)).toBe('Healthy');
    expect(computeServiceStatus(1, 2)).toBe('Degraded');
    expect(computeServiceStatus(0, 1)).toBe('Down');
    expect(computeServiceStatus(0, 0)).toBe('Scaled to zero');

    const readyNodes: K8sNode[] = [
      { metadata: { name: 'n1' }, status: { conditions: [{ type: 'Ready', status: 'True' }] } },
    ];
    const notReadyNodes: K8sNode[] = [
      { metadata: { name: 'n1' }, status: { conditions: [{ type: 'Ready', status: 'False' }] } },
    ];

    const healthyWithScaledZero = computeCoreServices(
      {
        'kube-system': {
          ...emptyNsWorkloads(),
          deployments: [
            { metadata: { name: 'coredns', uid: 'd1' }, spec: { replicas: 2 }, status: { readyReplicas: 2 } },
            { metadata: { name: 'optional-zero', uid: 'd2' }, spec: { replicas: 0 }, status: { readyReplicas: 0 } },
          ],
        },
        'platform-system': {
          ...emptyNsWorkloads(),
          deployments: [
            { metadata: { name: 'gateway', uid: 'd3' }, spec: { replicas: 1 }, status: { readyReplicas: 1 } },
          ],
        },
      },
      [],
    );

    expect(healthyWithScaledZero['kube-system'].find((s) => s.name === 'optional-zero')?.status).toBe(
      'Scaled to zero',
    );
    expect(
      computeClusterHealth({
        nodes: readyNodes,
        coreServices: healthyWithScaledZero,
        healthDataComplete: true,
      }),
    ).toBe('Healthy');

    // NotReady node -> Degraded
    expect(
      computeClusterHealth({
        nodes: notReadyNodes,
        coreServices: healthyWithScaledZero,
        healthDataComplete: true,
      }),
    ).toBe('Degraded');

    // Zero nodes -> Degraded
    expect(
      computeClusterHealth({
        nodes: [],
        coreServices: healthyWithScaledZero,
        healthDataComplete: true,
      }),
    ).toBe('Degraded');

    // Incomplete data -> Unknown
    expect(
      computeClusterHealth({
        nodes: readyNodes,
        coreServices: healthyWithScaledZero,
        healthDataComplete: false,
      }),
    ).toBe('Unknown');

    // 1/2 and 0/1 deployments -> Degraded and Down, overall Degraded
    const degradedServices = computeCoreServices(
      {
        'kube-system': {
          ...emptyNsWorkloads(),
          deployments: [
            { metadata: { name: 'dep-degraded', uid: 'd1' }, spec: { replicas: 2 }, status: { readyReplicas: 1 } },
            { metadata: { name: 'dep-down', uid: 'd2' }, spec: { replicas: 1 }, status: { readyReplicas: 0 } },
          ],
        },
        'platform-system': emptyNsWorkloads(),
      },
      [],
    );
    expect(degradedServices['kube-system'].find((s) => s.name === 'dep-degraded')?.status).toBe('Degraded');
    expect(degradedServices['kube-system'].find((s) => s.name === 'dep-down')?.status).toBe('Down');
    expect(
      computeClusterHealth({
        nodes: readyNodes,
        coreServices: degradedServices,
        healthDataComplete: true,
      }),
    ).toBe('Degraded');
  });

  it('aggregates restarts across old and new ReplicaSets, StatefulSets, DaemonSets, and control-plane static Pods', () => {
    const workloadsByNs: Record<'kube-system' | 'platform-system', CoreNamespaceWorkloads> = {
      'kube-system': {
        deployments: [
          { metadata: { name: 'coredns', uid: 'deploy-dns' }, spec: { replicas: 2 }, status: { readyReplicas: 2 } },
        ],
        statefulSets: [
          { metadata: { name: 'metrics-store', uid: 'sts-1' }, status: { readyReplicas: 1 } }, // spec.replicas omitted -> defaults to 1
        ],
        daemonSets: [
          { metadata: { name: 'cilium', uid: 'ds-1' }, status: { desiredNumberScheduled: 2, numberReady: 2 } },
        ],
        replicaSets: [
          {
            metadata: {
              name: 'coredns-old',
              uid: 'rs-old',
              ownerReferences: [{ kind: 'Deployment', name: 'coredns', uid: 'deploy-dns', controller: true }],
            },
          },
          {
            metadata: {
              name: 'coredns-new',
              uid: 'rs-new',
              ownerReferences: [{ kind: 'Deployment', name: 'coredns', uid: 'deploy-dns', controller: true }],
            },
          },
        ],
      },
      'platform-system': emptyNsWorkloads(),
    };

    const pods: K8sPod[] = [
      {
        metadata: {
          name: 'coredns-old-pod',
          namespace: 'kube-system',
          ownerReferences: [{ kind: 'ReplicaSet', name: 'coredns-old', uid: 'rs-old', controller: true }],
        },
        status: {
          containerStatuses: [{ restartCount: 2 }],
          initContainerStatuses: [{ restartCount: 1 }],
        },
      },
      {
        metadata: {
          name: 'coredns-new-pod',
          namespace: 'kube-system',
          ownerReferences: [{ kind: 'ReplicaSet', name: 'coredns-new', uid: 'rs-new', controller: true }],
        },
        status: { containerStatuses: [{ restartCount: 3 }] },
      },
      {
        metadata: {
          name: 'metrics-store-0',
          namespace: 'kube-system',
          ownerReferences: [{ kind: 'StatefulSet', name: 'metrics-store', uid: 'sts-1', controller: true }],
        },
        status: { containerStatuses: [{ restartCount: 4 }] },
      },
      {
        metadata: {
          name: 'cilium-abc',
          namespace: 'kube-system',
          ownerReferences: [{ kind: 'DaemonSet', name: 'cilium', uid: 'ds-1', controller: true }],
        },
        status: { containerStatuses: [{ restartCount: 5 }] },
      },
      {
        metadata: {
          name: 'kube-apiserver-node-a',
          namespace: 'kube-system',
          annotations: { 'kubernetes.io/config.mirror': 'mirror-hash' },
          labels: { component: 'kube-apiserver' },
        },
        status: {
          conditions: [{ type: 'Ready', status: 'True' }],
          containerStatuses: [{ restartCount: 2 }],
        },
      },
      {
        // Not a mirror pod -> must NOT be listed as static control-plane pod
        metadata: {
          name: 'etcd-debug',
          namespace: 'kube-system',
        },
        status: { conditions: [{ type: 'Ready', status: 'True' }] },
      },
    ];

    const services = computeCoreServices(workloadsByNs, pods)['kube-system'];
    expect(services.find((s) => s.name === 'coredns')?.restarts).toBe(6);
    expect(services.find((s) => s.name === 'metrics-store')).toMatchObject({
      desired: 1,
      ready: 1,
      restarts: 4,
      status: 'Healthy',
    });
    expect(services.find((s) => s.name === 'cilium')?.restarts).toBe(5);
    const staticPods = services.filter((s) => s.kind === 'Static Pod');
    expect(staticPods).toHaveLength(1);
    expect(staticPods[0]).toMatchObject({
      name: 'kube-apiserver-node-a',
      ready: 1,
      desired: 1,
      restarts: 2,
      status: 'Healthy',
    });
  });
});

describe('computePodEffectiveRequests and computeClusterCapacity', () => {
  it('computes hand-verified cluster and per-node capacity while excluding Succeeded/Failed and unscheduled pods', () => {
    const nodes: K8sNode[] = [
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
    ];

    const pods: K8sPod[] = [
      {
        metadata: { name: 'app-a', namespace: 'dev' },
        spec: {
          nodeName: 'node-a',
          containers: [{ name: 'app', resources: { requests: { cpu: '250m', memory: '1Gi' } } }],
        },
        status: { phase: 'Running' },
      },
      {
        metadata: { name: 'app-b', namespace: 'dev' },
        spec: {
          nodeName: 'node-b',
          containers: [{ name: 'app', resources: { requests: { cpu: '750m', memory: '2Gi' } } }],
        },
        status: { phase: 'Running' },
      },
      {
        metadata: { name: 'done-job', namespace: 'dev' },
        spec: {
          nodeName: 'node-b',
          containers: [{ name: 'job', resources: { requests: { cpu: '2', memory: '4Gi' } } }],
        },
        status: { phase: 'Succeeded' },
      },
      {
        metadata: { name: 'failed-job', namespace: 'dev' },
        spec: {
          nodeName: 'node-a',
          containers: [{ name: 'job', resources: { requests: { cpu: '1', memory: '2Gi' } } }],
        },
        status: { phase: 'Failed' },
      },
      {
        metadata: { name: 'pending-unscheduled', namespace: 'dev' },
        spec: {
          containers: [{ name: 'app', resources: { requests: { cpu: '500m', memory: '1Gi' } } }],
        },
        status: { phase: 'Pending' },
      },
    ];

    const podMetrics = {
      available: true,
      byPod: {
        'dev/app-a': { cpuNanoCores: 100_000_000, memoryBytes: 128 * 1024 ** 2 },
        'dev/app-b': { cpuNanoCores: 200_000_000, memoryBytes: 256 * 1024 ** 2 },
        // Stale metrics for terminated pods must be ignored
        'dev/done-job': { cpuNanoCores: 900_000_000, memoryBytes: 1024 ** 3 },
        'dev/failed-job': { cpuNanoCores: 800_000_000, memoryBytes: 1024 ** 3 },
      },
    };

    const summary = computeClusterCapacity(nodes, pods, podMetrics);

    expect(summary.totals.allocatableCpuNanoCores).toBe(6_000_000_000);
    expect(summary.totals.allocatableMemoryBytes).toBe(12 * 1024 ** 3);
    expect(summary.totals.allocatablePods).toBe(30);
    expect(summary.totals.requestedCpuNanoCores).toBe(1_000_000_000);
    expect(summary.totals.requestedMemoryBytes).toBe(3 * 1024 ** 3);
    expect(summary.totals.activePods).toBe(2);
    expect(summary.totals.cpuRequestPercent).toBeCloseTo(16.67, 2);
    expect(summary.totals.memoryRequestPercent).toBeCloseTo(25, 2);
    expect(summary.totals.podsPercent).toBeCloseTo(6.67, 2);
    expect(summary.totals.usageCpuNanoCores).toBe(300_000_000);
    expect(summary.totals.usageMemoryBytes).toBe(384 * 1024 ** 2);
    expect(summary.totals.partialUsage).toBe(false);

    expect(summary.nodes[0]).toMatchObject({
      name: 'node-a',
      requestedCpuNanoCores: 250_000_000,
      requestedMemoryBytes: 1 * 1024 ** 3,
      activePods: 1,
      usageCpuNanoCores: 100_000_000,
      usageMemoryBytes: 128 * 1024 ** 2,
      partialUsage: false,
    });
    expect(summary.nodes[1]).toMatchObject({
      name: 'node-b',
      requestedCpuNanoCores: 750_000_000,
      requestedMemoryBytes: 2 * 1024 ** 3,
      activePods: 1,
      usageCpuNanoCores: 200_000_000,
      usageMemoryBytes: 256 * 1024 ** 2,
      partialUsage: false,
    });
  });

  it('handles init peaks, sidecar init containers, pod-level requests, overhead, zero capacity, and partial metrics', () => {
    const complexPod: K8sPod = {
      metadata: { name: 'complex', namespace: 'dev' },
      spec: {
        nodeName: 'node-zero',
        initContainers: [
          {
            name: 'sidecar',
            restartPolicy: 'Always',
            resources: { requests: { cpu: '100m', memory: '128Mi' } },
          },
          {
            name: 'migrate',
            resources: { requests: { cpu: '400m', memory: '256Mi' } },
          },
        ],
        containers: [
          { name: 'app', resources: { requests: { cpu: '200m', memory: '512Mi' } } },
        ],
        overhead: { cpu: '50m', memory: '64Mi' },
      },
      status: { phase: 'Running' },
    };

    // CPU: init peak = 100m + 400m = 500m vs regular+sidecar = 200m + 100m = 300m -> 500m + 50m overhead = 550m
    // Memory: init peak = 128Mi + 256Mi = 384Mi vs regular+sidecar = 512Mi + 128Mi = 640Mi -> 640Mi + 64Mi overhead = 704Mi
    expect(computePodEffectiveRequests(complexPod)).toEqual({
      cpuNanoCores: 550_000_000,
      memoryBytes: 704 * 1024 ** 2,
    });

    const podLevelPod: K8sPod = {
      metadata: { name: 'pod-level', namespace: 'dev' },
      spec: {
        nodeName: 'node-zero',
        resources: { requests: { cpu: '1', memory: '1Gi' } },
        containers: [{ name: 'app', resources: { requests: { cpu: '100m', memory: '128Mi' } } }],
        overhead: { cpu: '25m', memory: '0' },
      },
      status: { phase: 'Running' },
    };
    expect(computePodEffectiveRequests(podLevelPod)).toEqual({
      cpuNanoCores: 1_025_000_000,
      memoryBytes: 1 * 1024 ** 3,
    });

    const zeroNode: K8sNode = {
      metadata: { name: 'node-zero' },
      status: {
        conditions: [{ type: 'Ready', status: 'True' }],
        allocatable: { cpu: '0', memory: '0', pods: '0' },
      },
    };
    const cap = computeClusterCapacity([zeroNode], [complexPod, podLevelPod], {
      available: true,
      byPod: {
        'dev/complex': { cpuNanoCores: 50_000_000, memoryBytes: 64 * 1024 ** 2 },
        // dev/pod-level missing -> partial coverage
      },
    });
    expect(cap.totals.cpuRequestPercent).toBeNull();
    expect(cap.totals.memoryRequestPercent).toBeNull();
    expect(cap.totals.podsPercent).toBeNull();
    expect(cap.totals.partialUsage).toBe(true);
    expect(cap.totals.observedPods).toBe(1);
    expect(cap.totals.activePods).toBe(2);
  });
});

describe('computeProjectSummary', () => {
  it('groups pods by phase, counts available deployments, and formats quota boundaries', () => {
    const summary = computeProjectSummary(
      [
        { status: { phase: 'Running' } },
        { status: { phase: 'Running' } },
        { status: { phase: 'Succeeded' } },
        { status: {} },
      ],
      [
        { metadata: { name: 'a' }, status: { availableReplicas: 2 } },
        { metadata: { name: 'b' }, status: { availableReplicas: 0 } },
      ],
      [
        {
          metadata: { name: 'dev-quota' },
          status: {
            used: { 'requests.cpu': '500m', pods: '2' },
            hard: { 'requests.cpu': '2', pods: '10' },
          },
        },
      ],
    );

    expect(summary.totalPods).toBe(4);
    expect(summary.podPhases).toEqual([
      { phase: 'Running', count: 2 },
      { phase: 'Pending', count: 0 },
      { phase: 'Succeeded', count: 1 },
      { phase: 'Failed', count: 0 },
      { phase: 'Unknown', count: 1 },
    ]);
    expect(summary.availableDeployments).toBe(1);
    expect(summary.totalDeployments).toBe(2);
    expect(summary.quotas).toHaveLength(1);
    expect(summary.quotas[0].rows[0]).toMatchObject({ resource: 'pods', used: '2', hard: '10', percent: 20 });
    expect(summary.quotas[0].rows[1]).toMatchObject({
      resource: 'requests.cpu',
      used: '500m',
      hard: '2',
      percent: 25,
    });
  });
});
