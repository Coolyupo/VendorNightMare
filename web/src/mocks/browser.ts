import { http, HttpResponse, ws } from 'msw';
import { setupWorker } from 'msw/browser';
import { base, me, projects, passwords } from '../api/client';
import type { Resource } from '../api/discovery';
import { matches, type Access } from '../rbac/Can';
import { collection, prefix } from '../api/discovery';

const resources: Resource[] = [
  ['', 'pods', 'Pod', true],
  ['', 'nodes', 'Node', false],
  ['', 'namespaces', 'Namespace', false],
  ['', 'services', 'Service', true],
  ['', 'endpoints', 'Endpoints', true],
  ['autoscaling', 'horizontalpodautoscalers', 'HorizontalPodAutoscaler', true],
  ['', 'events', 'Event', true],
  ['', 'persistentvolumeclaims', 'PersistentVolumeClaim', true],
  ['', 'persistentvolumes', 'PersistentVolume', false],
  ['', 'configmaps', 'ConfigMap', true],
  ['', 'secrets', 'Secret', true],
  ['', 'resourcequotas', 'ResourceQuota', true],
  ['apps', 'deployments', 'Deployment', true],
  ['apps', 'statefulsets', 'StatefulSet', true],
  ['apps', 'daemonsets', 'DaemonSet', true],
  ['apps', 'replicasets', 'ReplicaSet', true],
  ['apps', 'controllerrevisions', 'ControllerRevision', true],
  ['batch', 'jobs', 'Job', true],
  ['batch', 'cronjobs', 'CronJob', true],
  ['policy', 'poddisruptionbudgets', 'PodDisruptionBudget', true],
  ['networking.k8s.io', 'ingresses', 'Ingress', true],
  ['networking.k8s.io', 'networkpolicies', 'NetworkPolicy', true],
  ['discovery.k8s.io', 'endpointslices', 'EndpointSlice', true],
  ['storage.k8s.io', 'storageclasses', 'StorageClass', false],
  ['demo.io', 'widgets', 'Widget', true],
  ['tenancy.akuma.io', 'tenants', 'Tenant', false],
  ['iam.akuma.io', 'users', 'User', false],
  ['iam.akuma.io', 'groups', 'Group', false],
  ['catalog.akuma.io', 'catalogsources', 'CatalogSource', false],
  ['catalog.akuma.io', 'catalogtemplates', 'CatalogTemplate', false],
  ['catalog.akuma.io', 'catalogchartdetails', 'CatalogChartDetail', false],
  ['catalog.akuma.io', 'catalogreleases', 'CatalogRelease', true],
].map(([g, n, k, ns]) => ({
  group: String(g),
  version: g === 'autoscaling' ? 'v2' : String(g).endsWith('akuma.io') ? 'v1alpha1' : 'v1',
  name: String(n),
  kind: String(k),
  namespaced: Boolean(ns),
  verbs: ['get', 'list', 'watch', 'update', 'create', 'delete', 'patch'],
}));

const objects = new Map<string, any>();
const teams = ['team-a', 'team-b', 'dev'];
const credentials = new Map([
  ['admin', 'admin'],
  ['alice', 'alice'],
  ['dev', 'dev'],
]);
let rv = 1;
const watchPaths: string[] = [];
const watchers = new Set<(path: string, event: any) => void>();

const json = (v: any, status = 200) => HttpResponse.json(v, { status });
const fail = (code: number, message: string) =>
  json({ kind: 'Status', code, message }, code);

function resourceByName(name: string): Resource {
  return resources.find((r) => r.name === name)!;
}

function putObj(resourceName: string, ns: string, obj: any) {
  const r = resourceByName(resourceName);
  const key = collection(r, ns) + '/' + obj.metadata.name;
  objects.set(key, {
    kind: r.kind,
    apiVersion: [r.group, r.version].filter(Boolean).join('/'),
    ...obj,
    metadata: {
      resourceVersion: String(rv),
      generation: 1,
      ...(ns ? { namespace: ns } : {}),
      ...obj.metadata,
    },
  });
}

const sampleNames: Record<string, string[]> = {
  users: [...credentials.keys()],
  namespaces: [...teams, 'platform-system', 'kube-system'],
  deployments: ['frontend'],
  pods: ['frontend-0'],
  tenants: ['team-a'],
  widgets: ['sample'],
  groups: ['developers'],
};

for (const r of resources) {
  for (const ns of r.namespaced ? teams : ['']) {
    for (const name of sampleNames[r.name] ?? []) {
      putObj(r.name, ns, {
        metadata: { name, uid: `${r.name}-${ns || 'cluster'}-${name}` },
        spec:
          r.name === 'pods'
            ? {
                nodeName: ns === 'dev' ? 'worker-2' : 'worker-1',
                containers: [
                  {
                    name: 'app',
                    resources: { requests: { cpu: '250m', memory: '256Mi' } },
                  },
                ],
              }
            : r.name === 'deployments'
              ? { replicas: 2 }
              : r.name === 'catalogtemplates'
                ? {
                    displayName: 'Demo',
                    chart: 'demo',
                    version: '1.0.0',
                    sourceName: 'local',
                    digest: 'mock-demo',
                    description: 'Example chart for the mock Console.',
                  }
                : {},
        status: {
          phase: 'Running',
          readyReplicas: 2,
          updatedReplicas: 2,
          availableReplicas: 2,
          observedGeneration: 1,
          conditions: [{ type: 'Ready', status: 'True' }],
          containerStatuses: [{ name: 'app', ready: true, restartCount: 0 }],
        },
      });
    }
  }
}

// Seed cluster nodes
for (const nodeName of ['worker-1', 'worker-2']) {
  putObj('nodes', '', {
    metadata: { name: nodeName, uid: `node-${nodeName}` },
    status: {
      conditions: [{ type: 'Ready', status: 'True' }],
      allocatable: { cpu: '4', memory: '8Gi', pods: '110' },
    },
  });
}

// Seed kube-system core workloads & control-plane static pods
putObj('deployments', 'kube-system', {
  metadata: { name: 'coredns', uid: 'deploy-coredns' },
  spec: { replicas: 2 },
  status: { readyReplicas: 2, availableReplicas: 2, updatedReplicas: 2 },
});
putObj('replicasets', 'kube-system', {
  metadata: {
    name: 'coredns-rs1',
    uid: 'rs-coredns-1',
    ownerReferences: [
      { kind: 'Deployment', name: 'coredns', uid: 'deploy-coredns', controller: true },
    ],
  },
});
for (const [idx, nodeName] of ['worker-1', 'worker-2'].entries()) {
  putObj('pods', 'kube-system', {
    metadata: {
      name: `coredns-${idx}`,
      uid: `pod-coredns-${idx}`,
      ownerReferences: [
        { kind: 'ReplicaSet', name: 'coredns-rs1', uid: 'rs-coredns-1', controller: true },
      ],
    },
    spec: {
      nodeName,
      containers: [
        { name: 'coredns', resources: { requests: { cpu: '100m', memory: '128Mi' } } },
      ],
    },
    status: {
      phase: 'Running',
      conditions: [{ type: 'Ready', status: 'True' }],
      containerStatuses: [{ name: 'coredns', ready: true, restartCount: idx === 0 ? 1 : 0 }],
    },
  });
}

putObj('daemonsets', 'kube-system', {
  metadata: { name: 'cilium', uid: 'ds-cilium' },
  status: { desiredNumberScheduled: 2, numberReady: 2 },
});
for (const [idx, nodeName] of ['worker-1', 'worker-2'].entries()) {
  putObj('pods', 'kube-system', {
    metadata: {
      name: `cilium-${idx}`,
      uid: `pod-cilium-${idx}`,
      ownerReferences: [
        { kind: 'DaemonSet', name: 'cilium', uid: 'ds-cilium', controller: true },
      ],
    },
    spec: {
      nodeName,
      containers: [
        { name: 'cilium-agent', resources: { requests: { cpu: '200m', memory: '256Mi' } } },
      ],
    },
    status: {
      phase: 'Running',
      conditions: [{ type: 'Ready', status: 'True' }],
      containerStatuses: [{ name: 'cilium-agent', ready: true, restartCount: 0 }],
    },
  });
}

// One more component than fits on the first page
putObj('daemonsets', 'kube-system', {
  metadata: { name: 'kube-proxy', uid: 'ds-kube-proxy' },
  status: { desiredNumberScheduled: 2, numberReady: 2 },
});

for (const [comp, cpu, mem] of [
  ['kube-apiserver', '250m', '512Mi'],
  ['etcd', '150m', '256Mi'],
  ['kube-controller-manager', '100m', '128Mi'],
  ['kube-scheduler', '100m', '128Mi'],
] as const) {
  putObj('pods', 'kube-system', {
    metadata: {
      name: `${comp}-worker-1`,
      uid: `pod-${comp}`,
      labels: { component: comp },
      annotations: { 'kubernetes.io/config.mirror': `mirror-${comp}` },
    },
    spec: {
      nodeName: 'worker-1',
      containers: [{ name: comp, resources: { requests: { cpu, memory: mem } } }],
    },
    status: {
      phase: 'Running',
      conditions: [{ type: 'Ready', status: 'True' }],
      containerStatuses: [{ name: comp, ready: true, restartCount: 0 }],
    },
  });
}

// Seed platform-system core workloads
for (const [name, replicas, cpu, mem] of [
  ['platform-gateway', 2, '200m', '256Mi'],
  ['platform-apiserver', 1, '150m', '256Mi'],
  ['platform-controller', 1, '150m', '256Mi'],
] as const) {
  const deployUid = `deploy-${name}`;
  const rsUid = `rs-${name}`;
  putObj('deployments', 'platform-system', {
    metadata: { name, uid: deployUid },
    spec: { replicas },
    status: { readyReplicas: replicas, availableReplicas: replicas, updatedReplicas: replicas },
  });
  putObj('replicasets', 'platform-system', {
    metadata: {
      name: `${name}-rs1`,
      uid: rsUid,
      ownerReferences: [{ kind: 'Deployment', name, uid: deployUid, controller: true }],
    },
  });
  for (let i = 0; i < replicas; i++) {
    putObj('pods', 'platform-system', {
      metadata: {
        name: `${name}-${i}`,
        uid: `pod-${name}-${i}`,
        ownerReferences: [{ kind: 'ReplicaSet', name: `${name}-rs1`, uid: rsUid, controller: true }],
      },
      spec: {
        nodeName: i % 2 === 0 ? 'worker-1' : 'worker-2',
        containers: [{ name, resources: { requests: { cpu, memory: mem } } }],
      },
      status: {
        phase: 'Running',
        conditions: [{ type: 'Ready', status: 'True' }],
        containerStatuses: [{ name, ready: true, restartCount: 0 }],
      },
    });
  }
}

// Terminated pod in dev (must be excluded from cluster capacity/usage, shown as Succeeded in dev project view)
putObj('pods', 'dev', {
  metadata: { name: 'dev-setup-job', uid: 'pod-dev-setup-job' },
  spec: {
    nodeName: 'worker-2',
    containers: [{ name: 'setup', resources: { requests: { cpu: '2', memory: '4Gi' } } }],
  },
  status: {
    phase: 'Succeeded',
    conditions: [{ type: 'Ready', status: 'False' }],
    containerStatuses: [{ name: 'setup', ready: false, restartCount: 0 }],
  },
});

// ResourceQuota in dev only (team-a intentionally has none)
putObj('resourcequotas', 'dev', {
  metadata: { name: 'dev-quota', uid: 'quota-dev' },
  status: {
    used: { 'requests.cpu': '250m', 'requests.memory': '256Mi', pods: '1' },
    hard: { 'requests.cpu': '2', 'requests.memory': '4Gi', pods: '10' },
  },
});

const createdAt = new Date(Date.now() - 3_600_000).toISOString();
const owner = (uid: string, name: string, kind: string) => ({ uid, name, kind, controller: true });
for (const ns of teams) {
  const deployment = objects.get(collection(resourceByName('deployments'), ns) + '/frontend');
  deployment.metadata.creationTimestamp = createdAt;
  deployment.spec.template = { metadata: { labels: { app: 'frontend' } }, spec: { containers: [{ name: 'app', image: 'example/frontend' }] } };
  const uid = 'frontend-rs-' + ns;
  putObj('replicasets', ns, {
    metadata: { name: 'frontend-rs', uid, creationTimestamp: createdAt,
      ownerReferences: [owner(deployment.metadata.uid, 'frontend', 'Deployment')],
      annotations: { 'deployment.kubernetes.io/revision': '1' } },
    spec: { replicas: 2 }, status: { readyReplicas: 2 }
  });
  const pod = objects.get(collection(resourceByName('pods'), ns) + '/frontend-0');
  pod.metadata.creationTimestamp = createdAt;
  pod.metadata.labels = { app: 'frontend' };
  pod.metadata.ownerReferences = [owner(uid, 'frontend-rs', 'ReplicaSet')];
  pod.status.podIP = ns === 'dev' ? '10.0.3.10' : ns === 'team-b' ? '10.0.2.10' : '10.0.1.5';
}
putObj('deployments', 'team-a', {
  metadata: { name: 'web', uid: 'web-deployment', creationTimestamp: createdAt },
  spec: { replicas: 3, template: { metadata: { labels: { app: 'web' } }, spec: { containers: [{ name: 'app', image: 'example/web' }] } } },
  status: { observedGeneration: 1, updatedReplicas: 3, availableReplicas: 1, readyReplicas: 1 }
});
for (const [name, replicas] of [['web-old', 0], ['web-current', 3]] as const) {
  putObj('replicasets', 'team-a', {
    metadata: { name, uid: name + '-uid', creationTimestamp: createdAt,
      ownerReferences: [owner('web-deployment', 'web', 'Deployment')],
      annotations: { 'deployment.kubernetes.io/revision': replicas ? '2' : '1' } },
    spec: { replicas }, status: { readyReplicas: replicas ? 1 : 0 }
  });
}
for (const [index, reason] of ['CrashLoopBackOff', 'ImagePullBackOff', 'Terminating'].entries()) {
  const name = 'web-' + index;
  putObj('pods', 'team-a', {
    metadata: { name, uid: name + '-uid', creationTimestamp: createdAt,
      labels: { app: 'web' },
      ...(reason === 'Terminating' ? { deletionTimestamp: new Date().toISOString() } : {}),
      ownerReferences: [owner('web-current-uid', 'web-current', 'ReplicaSet')] },
    spec: { nodeName: 'worker-1', containers: [{ name: 'app', image: 'example/web' }] },
    status: { phase: 'Running', podIP: '10.0.1.' + (10 + index), containerStatuses: [
      { name: 'app', ready: reason === 'Terminating', restartCount: index ? 0 : 3,
        state: reason === 'Terminating' ? { running: {} } : { waiting: { reason } },
        ...(index === 0 ? { lastState: { terminated: { reason: 'Error', exitCode: 1 } } } : {}) }
    ] }
  });
  putObj('events', 'team-a', {
    metadata: { name: name + '-event', uid: name + '-event-uid', creationTimestamp: createdAt },
    involvedObject: { kind: 'Pod', name, uid: name + '-uid', namespace: 'team-a' },
    type: 'Warning', reason, message: 'Event for ' + name
  });
}
putObj('horizontalpodautoscalers', 'team-a', {
  metadata: { name: 'web-hpa', creationTimestamp: createdAt },
  spec: { scaleTargetRef: { apiVersion: 'apps/v1', kind: 'Deployment', name: 'web' }, minReplicas: 2, maxReplicas: 5,
    metrics: [{ type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 80 } } }] },
  status: { currentReplicas: 3, desiredReplicas: 3, currentMetrics: [
    { type: 'Resource', resource: { name: 'cpu', current: { averageUtilization: 60 } } }
  ] }
});
putObj('horizontalpodautoscalers', 'team-b', {
  metadata: { name: 'unavailable-hpa', creationTimestamp: createdAt },
  spec: { scaleTargetRef: { apiVersion: 'apps/v1', kind: 'Deployment', name: 'missing' }, maxReplicas: 4 },
  status: { conditions: [{ type: 'AbleToScale', status: 'False', reason: 'FailedGetScale', message: 'The target deployment was not found.' }] }
});

// The same names exist in every team so that actions and links must respect the namespace.
for (const ns of teams) {
  const volume = 'pv-' + ns, claimUid = 'claim-data-' + ns;
  const storage = { accessModes: ['ReadWriteOnce'], storageClassName: 'standard' };
  putObj('persistentvolumes', '', {
    metadata: { name: volume, uid: volume + '-uid', creationTimestamp: createdAt },
    spec: { ...storage, capacity: { storage: '10Gi' }, persistentVolumeReclaimPolicy: 'Delete',
      claimRef: { kind: 'PersistentVolumeClaim', namespace: ns, name: 'data', uid: claimUid } },
    status: { phase: 'Bound' }
  });
  putObj('persistentvolumeclaims', ns, {
    metadata: { name: 'data', uid: claimUid, creationTimestamp: createdAt },
    spec: { ...storage, volumeName: volume, resources: { requests: { storage: '8Gi' } } },
    status: { phase: 'Bound', accessModes: ['ReadWriteOnce'], capacity: { storage: '10Gi' } }
  });
  putObj('persistentvolumeclaims', ns, {
    metadata: { name: 'waiting', uid: 'claim-waiting-' + ns, creationTimestamp: createdAt },
    spec: { ...storage, storageClassName: 'missing', resources: { requests: { storage: '5Gi' } } },
    status: { phase: 'Pending' }
  });
  putObj('events', ns, {
    metadata: { name: 'waiting-event', uid: 'claim-event-' + ns, creationTimestamp: createdAt },
    involvedObject: { kind: 'PersistentVolumeClaim', name: 'waiting', uid: 'claim-waiting-' + ns, namespace: ns },
    type: 'Warning', reason: 'ProvisioningFailed', message: 'StorageClass missing was not found in ' + ns
  });
  objects.get(collection(resourceByName('pods'), ns) + '/frontend-0').spec.volumes =
    [{ name: 'data', persistentVolumeClaim: { claimName: 'data' } }];
  putObj('configmaps', ns, {
    metadata: { name: 'settings', uid: 'settings-' + ns, creationTimestamp: createdAt },
    data: { 'app.conf': 'mode=' + ns + '\nretries=3' }, binaryData: { 'logo.bin': btoa('\x00\x01\x02\xff') }
  });
  putObj('secrets', ns, {
    metadata: { name: 'credentials', uid: 'credentials-' + ns, creationTimestamp: createdAt }, type: 'Opaque',
    data: { username: btoa('mock-user-' + ns), password: btoa('mock-password-' + ns), 'key.bin': btoa('\x00\x10\x80\xff\xfe') }
  });
}

// Seed cluster-scoped StorageClass for Explorer SSAR filtering
putObj('storageclasses', '', {
  metadata: { name: 'standard', uid: 'sc-standard', creationTimestamp: createdAt },
  provisioner: 'kubernetes.io/no-provisioner',
});

// Seed CatalogSources, separated CatalogTemplates (no readme/defaultValues), CatalogChartDetails, and cross-namespace CatalogReleases
const demoSchema = {
  type: 'object',
  required: ['color'],
  properties: {
    color: { type: 'string', enum: ['red', 'blue'] },
    replicas: { type: 'integer', default: 1 },
  },
};

putObj('catalogsources', '', {
  metadata: { name: 'local', uid: 'src-local-uid', generation: 1, creationTimestamp: createdAt },
  spec: {
    displayName: 'Local Charts',
    url: 'https://charts.akuma.local',
    sourceType: 'helm-repo',
    syncIntervalSeconds: 300,
  },
  status: {
    lastSyncTime: '2026-12-31T08:00:00Z',
    templateCount: 8,
    conditions: [
      { type: 'Syncing', status: 'False', reason: 'Idle', observedGeneration: 1 },
      { type: 'Ready', status: 'True', reason: 'Synced', observedGeneration: 1 },
    ],
  },
});

putObj('catalogsources', '', {
  metadata: { name: 'community', uid: 'src-community-uid', generation: 1, creationTimestamp: createdAt },
  spec: {
    displayName: 'Community Charts',
    url: 'https://charts.community.example',
    sourceType: 'helm-repo',
    syncIntervalSeconds: 300,
  },
  status: {
    lastSyncTime: '2026-12-31T08:05:00Z',
    templateCount: 2,
    conditions: [
      { type: 'Syncing', status: 'False', reason: 'Idle', observedGeneration: 1 },
      { type: 'Ready', status: 'True', reason: 'Synced', observedGeneration: 1 },
    ],
  },
});

putObj('catalogtemplates', '', {
  metadata: { name: 'local-demo-1-0-0', uid: 'tpl-demo-1-0-0', creationTimestamp: createdAt },
  spec: {
    sourceName: 'local',
    chart: 'demo',
    version: '1.0.0',
    digest: '1'.repeat(64),
    displayName: 'Demo',
    category: 'Application',
    description: 'Example chart for the mock Console.',
    appVersion: '1.0.0',
    created: '2026-12-01T08:00:00Z',
    kubeVersion: '>=1.30.0',
    home: 'https://demo.akuma.local',
    sources: ['https://github.com/akuma/demo'],
    maintainers: [{ name: 'Platform Team', email: 'platform@akuma.local', url: 'https://akuma.local' }],
    detailRef: 'local-demo',
    valuesSchema: demoSchema,
  },
});

putObj('catalogtemplates', '', {
  metadata: { name: 'local-demo-1-1-0', uid: 'tpl-demo-1-1-0', creationTimestamp: createdAt },
  spec: {
    sourceName: 'local',
    chart: 'demo',
    version: '1.1.0',
    digest: '2'.repeat(64),
    displayName: 'Demo',
    category: 'Application',
    description: 'Example chart for the mock Console.',
    appVersion: '1.1.0',
    created: '2026-12-20T08:00:00Z',
    kubeVersion: '>=1.31.0',
    home: 'https://demo.akuma.local',
    sources: ['https://github.com/akuma/demo'],
    maintainers: [{ name: 'Platform Team', email: 'platform@akuma.local', url: 'https://akuma.local' }],
    detailRef: 'local-demo',
    valuesSchema: demoSchema,
  },
});

putObj('catalogtemplates', '', {
  metadata: { name: 'local-broken-icon-2-0-0', uid: 'tpl-broken-2-0-0', creationTimestamp: createdAt },
  spec: {
    sourceName: 'local',
    chart: 'broken-icon-app',
    version: '2.0.0',
    digest: '3'.repeat(64),
    displayName: 'Broken Icon App',
    category: 'Database',
    description: 'Chart with an unreachable icon URL and no maintainers.',
    icon: 'https://127.0.0.1:1/missing-icon.png',
    appVersion: '16.2',
    created: '2026-12-10T08:00:00Z',
    detailRef: 'local-broken-icon-app',
  },
});

putObj('catalogtemplates', '', {
  metadata: { name: 'local-long-readme-1-0-0', uid: 'tpl-long-1-0-0', creationTimestamp: createdAt },
  spec: {
    sourceName: 'local',
    chart: 'long-readme',
    version: '1.0.0',
    digest: '4'.repeat(64),
    displayName: 'Long Readme Chart',
    category: 'Observability',
    description: 'Chart with a controller-truncated 128 KiB README.',
    appVersion: '0.9.0',
    created: '2026-12-12T08:00:00Z',
    detailRef: 'local-long-readme',
  },
});

putObj('catalogtemplates', '', {
  metadata: { name: 'community-demo-3-0-0', uid: 'tpl-comm-demo-3-0-0', creationTimestamp: createdAt },
  spec: {
    sourceName: 'community',
    chart: 'demo',
    version: '3.0.0',
    digest: '5'.repeat(64),
    displayName: 'Demo',
    category: 'Networking',
    description: 'Community edition demo chart from a separate source.',
    appVersion: '3.0.0',
    created: '2026-12-18T08:00:00Z',
    detailRef: 'community-demo',
  },
});

putObj('catalogtemplates', '', {
  metadata: { name: 'community-plain-1-0-0', uid: 'tpl-comm-plain-1-0-0', creationTimestamp: createdAt },
  spec: {
    sourceName: 'community',
    chart: 'plain',
    version: '1.0.0',
    digest: '6'.repeat(64),
    displayName: 'Plain Chart',
    category: 'Utilities',
    description: 'Schema-free chart configured through YAML.',
    appVersion: '1.0.0',
    created: '2026-12-05T08:00:00Z',
    detailRef: 'community-plain',
  },
});

// Enough charts for a second page
for (const [chart, displayName] of [['queue-worker', 'Queue Worker'], ['redis-cache', 'Redis Cache'], ['scheduler', 'Scheduler'], ['web-proxy', 'Web Proxy']]) {
  putObj('catalogtemplates', '', {
    metadata: { name: `local-${chart}-1-0-0`, uid: `tpl-${chart}`, creationTimestamp: createdAt },
    spec: {
      sourceName: 'local', chart, version: '1.0.0', digest: '7'.repeat(64), displayName,
      category: 'Utilities', description: `${displayName} for the mock Console.`, created: '2026-12-03T08:00:00Z',
    },
  });
}

putObj('catalogchartdetails', '', {
  metadata: { name: 'local-demo', uid: 'dtl-local-demo', creationTimestamp: createdAt },
  spec: {
    sourceName: 'local',
    chart: 'demo',
    version: '1.1.0',
    digest: '2'.repeat(64),
    readme: [
      '# Demo Chart',
      '',
      'Deploys the **Demo** service with configurable `replicas` and *color*.',
      '',
      '## Usage',
      '',
      '- Configure `replicas` and `color`',
      '- Review [Documentation](https://demo.akuma.local/docs) or jump to [Usage](#usage)',
      '',
      '| Parameter | Default |',
      '| --- | --- |',
      '| `replicas` | `1` |',
      '| `color` | `blue` |',
      '',
      '```yaml',
      'replicas: 2',
      'color: blue',
      '```',
      '',
      '<script>window.__xss = 1;</script>',
      '<img src=x onerror="window.__xss = 2">',
      '[Unsafe link](javascript:window.__xss=3)',
    ].join('\n'),
    defaultValues: 'replicas: 1\ncolor: blue\n',
  },
});

putObj('catalogchartdetails', '', {
  metadata: { name: 'local-broken-icon-app', uid: 'dtl-local-broken', creationTimestamp: createdAt },
  spec: {
    sourceName: 'local',
    chart: 'broken-icon-app',
    version: '2.0.0',
    digest: '3'.repeat(64),
    readme: '# Broken Icon App\n\nUses a fallback icon when the declared icon URL fails.',
    defaultValues: 'storageSize: 10Gi\n',
  },
});

putObj('catalogchartdetails', '', {
  metadata: { name: 'local-long-readme', uid: 'dtl-local-long', creationTimestamp: createdAt },
  spec: {
    sourceName: 'local',
    chart: 'long-readme',
    version: '1.0.0',
    digest: '4'.repeat(64),
    readme: '# Long Readme Chart\n\n' + 'Observability documentation block.\n'.repeat(120),
    readmeTruncated: true,
    defaultValues: 'retentionDays: 14\n',
  },
});

putObj('catalogchartdetails', '', {
  metadata: { name: 'community-demo', uid: 'dtl-comm-demo', creationTimestamp: createdAt },
  spec: {
    sourceName: 'community',
    chart: 'demo',
    version: '3.0.0',
    digest: '5'.repeat(64),
    readme: '# Community Demo\n\nPublished by the community repository.',
    defaultValues: 'enabled: true\n',
  },
});

putObj('catalogchartdetails', '', {
  metadata: { name: 'community-plain', uid: 'dtl-comm-plain', creationTimestamp: createdAt },
  spec: {
    sourceName: 'community',
    chart: 'plain',
    version: '1.0.0',
    digest: '6'.repeat(64),
    readme: '# Plain Chart\n\nConfigured via raw YAML values.',
    defaultValues: 'greeting: hello\n',
  },
});

putObj('catalogreleases', 'team-a', {
  metadata: { name: 'demo-release', uid: 'rel-team-a-demo', generation: 1, creationTimestamp: createdAt },
  spec: { templateRef: { name: 'local-demo-1-0-0' }, values: { color: 'red', replicas: 1 }, paused: false },
  status: {
    phase: 'Ready',
    conditions: [{ type: 'Ready', status: 'True', reason: 'Deployed', observedGeneration: 1 }],
  },
});

putObj('catalogreleases', 'team-b', {
  metadata: { name: 'demo-staging', uid: 'rel-team-b-demo', generation: 1, creationTimestamp: createdAt },
  spec: { templateRef: { name: 'local-demo-1-1-0' }, values: { color: 'blue', replicas: 2 }, paused: false },
  status: {
    phase: 'Ready',
    conditions: [{ type: 'Ready', status: 'True', reason: 'Deployed', observedGeneration: 1 }],
  },
});

// Seed namespace labels and named container ports for NetworkPolicy peers in the path simulation
for (const name of sampleNames.namespaces) {
  const namespace = objects.get(collection(resourceByName('namespaces'), '') + '/' + name);
  namespace.metadata.labels = {
    'kubernetes.io/metadata.name': name,
    ...(teams.includes(name) ? { 'tenancy.akuma.io/tenant': name } : {}),
  };
}
for (const name of ['web-2', 'frontend-0']) {
  objects.get(collection(resourceByName('pods'), 'team-a') + '/' + name).spec.containers[0].ports =
    [{ name: 'http', containerPort: 8080, protocol: 'TCP' }];
}

// Seed Traffic fixtures for team-a (complete chain, breakpoints, no-Ingress Service, two policies)
putObj('pods', 'team-a', {
  metadata: { name: 'unready-0', uid: 'unready-0-uid', creationTimestamp: createdAt, labels: { app: 'unready' } },
  spec: { nodeName: 'worker-2', containers: [{ name: 'app', image: 'example/unready' }] },
  status: {
    phase: 'Running',
    podIP: '10.0.1.25',
    conditions: [{ type: 'Ready', status: 'False' }],
    containerStatuses: [{ name: 'app', ready: false, restartCount: 0, state: { running: {} } }],
  },
});
putObj('ingresses', 'team-a', {
  metadata: { name: 'web-ingress', uid: 'ing-web-team-a', creationTimestamp: createdAt },
  spec: {
    ingressClassName: 'cilium',
    tls: [{ hosts: ['web.team-a.local'], secretName: 'web-tls' }],
    rules: [
      {
        host: 'web.team-a.local',
        http: {
          paths: [
            {
              path: '/',
              pathType: 'Prefix',
              backend: { service: { name: 'web', port: { number: 80 } } },
            },
          ],
        },
      },
    ],
  },
  status: { loadBalancer: { ingress: [{ ip: '203.0.113.10' }] } },
});
putObj('ingresses', 'team-a', {
  metadata: { name: 'broken-ingress', uid: 'ing-broken-team-a', creationTimestamp: createdAt },
  spec: {
    ingressClassName: 'cilium',
    rules: [
      {
        host: 'broken.team-a.local',
        http: {
          paths: [
            {
              path: '/missing',
              pathType: 'Prefix',
              backend: { service: { name: 'missing-svc', port: { number: 80 } } },
            },
            {
              path: '/bad-port',
              pathType: 'Prefix',
              backend: { service: { name: 'web', port: { number: 9090 } } },
            },
          ],
        },
      },
    ],
  },
});
putObj('services', 'team-a', {
  metadata: { name: 'web', uid: 'svc-web-team-a', creationTimestamp: createdAt },
  spec: {
    type: 'ClusterIP',
    clusterIP: '10.96.1.10',
    selector: { app: 'web' },
    ports: [{ name: 'http', protocol: 'TCP', port: 80, targetPort: 8080 }],
  },
});
putObj('services', 'team-a', {
  metadata: { name: 'orphan-svc', uid: 'svc-orphan-team-a', creationTimestamp: createdAt },
  spec: {
    type: 'ClusterIP',
    clusterIP: '10.96.1.20',
    selector: { app: 'nonexistent' },
    ports: [{ name: 'http', protocol: 'TCP', port: 80, targetPort: 80 }],
  },
});
putObj('services', 'team-a', {
  metadata: { name: 'unready-svc', uid: 'svc-unready-team-a', creationTimestamp: createdAt },
  spec: {
    type: 'ClusterIP',
    clusterIP: '10.96.1.30',
    selector: { app: 'unready' },
    ports: [{ name: 'http', protocol: 'TCP', port: 80, targetPort: 8080 }],
  },
});
putObj('services', 'team-a', {
  metadata: { name: 'internal-api', uid: 'svc-internal-team-a', creationTimestamp: createdAt },
  spec: {
    type: 'ClusterIP',
    clusterIP: '10.96.1.40',
    selector: { app: 'frontend' },
    ports: [{ name: 'http', protocol: 'TCP', port: 8080, targetPort: 8080 }],
  },
});
putObj('endpointslices', 'team-a', {
  metadata: {
    name: 'web-slice',
    uid: 'eps-web-team-a',
    creationTimestamp: createdAt,
    labels: { 'kubernetes.io/service-name': 'web' },
  },
  addressType: 'IPv4',
  ports: [{ name: 'http', protocol: 'TCP', port: 8080 }],
  endpoints: [
    { addresses: ['10.0.1.12'], conditions: { ready: true }, targetRef: { kind: 'Pod', name: 'web-2', namespace: 'team-a', uid: 'web-2-uid' } },
  ],
});
putObj('endpointslices', 'team-a', {
  metadata: {
    name: 'unready-slice',
    uid: 'eps-unready-team-a',
    creationTimestamp: createdAt,
    labels: { 'kubernetes.io/service-name': 'unready-svc' },
  },
  addressType: 'IPv4',
  ports: [{ name: 'http', protocol: 'TCP', port: 8080 }],
  endpoints: [
    { addresses: ['10.0.1.25'], conditions: { ready: false }, targetRef: { kind: 'Pod', name: 'unready-0', namespace: 'team-a', uid: 'unready-0-uid' } },
  ],
});
putObj('endpointslices', 'team-a', {
  metadata: {
    name: 'internal-api-slice',
    uid: 'eps-internal-team-a',
    creationTimestamp: createdAt,
    labels: { 'kubernetes.io/service-name': 'internal-api' },
  },
  addressType: 'IPv4',
  ports: [{ name: 'http', protocol: 'TCP', port: 8080 }],
  endpoints: [
    { addresses: ['10.0.1.5'], conditions: { ready: true }, targetRef: { kind: 'Pod', name: 'frontend-0', namespace: 'team-a', uid: 'pods-team-a-frontend-0' } },
  ],
});
putObj('networkpolicies', 'team-a', {
  metadata: { name: 'akuma-tenant-isolation', uid: 'np-iso-team-a', creationTimestamp: createdAt },
  spec: { podSelector: {}, policyTypes: ['Ingress', 'Egress'] },
});
putObj('networkpolicies', 'team-a', {
  metadata: { name: 'allow-web-ingress', uid: 'np-web-team-a', creationTimestamp: createdAt },
  spec: { podSelector: { matchLabels: { app: 'web' } }, policyTypes: ['Ingress'] },
});

// internal-api accepts platform-system and team-b. web stays closed, and team-b itself restricts egress.
putObj('networkpolicies', 'team-a', {
  metadata: { name: 'allow-internal-api', uid: 'np-internal-team-a', creationTimestamp: createdAt },
  spec: {
    podSelector: { matchLabels: { app: 'frontend' } },
    policyTypes: ['Ingress'],
    ingress: [
      {
        from: [{ namespaceSelector: { matchExpressions: [
          { key: 'kubernetes.io/metadata.name', operator: 'In', values: ['platform-system', 'team-b'] },
        ] } }],
        ports: [{ protocol: 'TCP', port: 'http' }],
      },
    ],
  },
});

// Seed Traffic fixtures for dev (complete chain)
putObj('ingresses', 'dev', {
  metadata: { name: 'dev-ingress', uid: 'ing-dev', creationTimestamp: createdAt },
  spec: {
    ingressClassName: 'cilium',
    rules: [
      {
        host: 'dev.local',
        http: {
          paths: [
            { path: '/', pathType: 'Prefix', backend: { service: { name: 'frontend', port: { number: 80 } } } },
          ],
        },
      },
    ],
  },
});
putObj('services', 'dev', {
  metadata: { name: 'frontend', uid: 'svc-frontend-dev', creationTimestamp: createdAt },
  spec: {
    type: 'ClusterIP',
    clusterIP: '10.96.3.10',
    selector: { app: 'frontend' },
    ports: [{ name: 'http', protocol: 'TCP', port: 80, targetPort: 8080 }],
  },
});
putObj('endpointslices', 'dev', {
  metadata: {
    name: 'frontend-slice',
    uid: 'eps-frontend-dev',
    creationTimestamp: createdAt,
    labels: { 'kubernetes.io/service-name': 'frontend' },
  },
  addressType: 'IPv4',
  ports: [{ name: 'http', protocol: 'TCP', port: 8080 }],
  endpoints: [
    { addresses: ['10.0.3.10'], conditions: { ready: true }, targetRef: { kind: 'Pod', name: 'frontend-0', namespace: 'dev', uid: 'pods-dev-frontend-0' } },
  ],
});
putObj('networkpolicies', 'dev', {
  metadata: { name: 'akuma-tenant-isolation', uid: 'np-iso-dev', creationTimestamp: createdAt },
  spec: { podSelector: {}, policyTypes: ['Ingress', 'Egress'] },
});

// team-b has ONLY the default isolation NetworkPolicy (empty project for Traffic topology)
putObj('networkpolicies', 'team-b', {
  metadata: { name: 'akuma-tenant-isolation', uid: 'np-iso-team-b', creationTimestamp: createdAt },
  spec: { podSelector: {}, policyTypes: ['Ingress', 'Egress'] },
});

// Seed cross-namespace events (24 events so the fixed-height panel overflows and scrolls)
const seedEventNamespaces = ['kube-system', 'platform-system', 'dev', 'team-a', 'team-b'];
for (let i = 1; i <= 24; i++) {
  const ns = seedEventNamespaces[(i - 1) % seedEventNamespaces.length];
  const isWarn = i % 5 === 0;
  const ts = new Date(Date.UTC(2026, 11, 31, 7, i, 0)).toISOString();
  putObj('events', ns, {
    metadata: {
      name: `event-${ns}-${i}`,
      uid: `mock-ev-${i}`,
      creationTimestamp: ts,
    },
    type: isWarn ? 'Warning' : 'Normal',
    reason: isWarn ? 'ProbeSlow' : 'Started',
    message: isWarn
      ? `Readiness probe latency elevated in ${ns} (sample ${i})`
      : `Container reconciled cleanly in ${ns} (sample ${i})`,
    count: isWarn ? 3 : 1,
    lastTimestamp: ts,
    involvedObject: {
      kind: 'Pod',
      name: ns === 'kube-system' ? 'coredns-0' : ns === 'platform-system' ? 'platform-gateway-0' : 'frontend-0',
      namespace: ns,
    },
  });
}

const podMetricsSamples: Record<string, { cpu: string; memory: string }> = {
  'kube-system/coredns-0': { cpu: '40m', memory: '48Mi' },
  'kube-system/coredns-1': { cpu: '35m', memory: '46Mi' },
  'kube-system/cilium-0': { cpu: '90m', memory: '140Mi' },
  'kube-system/cilium-1': { cpu: '85m', memory: '132Mi' },
  'kube-system/kube-apiserver-worker-1': { cpu: '160m', memory: '320Mi' },
  'kube-system/etcd-worker-1': { cpu: '95m', memory: '180Mi' },
  'kube-system/kube-controller-manager-worker-1': { cpu: '45m', memory: '72Mi' },
  'kube-system/kube-scheduler-worker-1': { cpu: '25m', memory: '48Mi' },
  'platform-system/platform-gateway-0': { cpu: '60m', memory: '96Mi' },
  'platform-system/platform-gateway-1': { cpu: '55m', memory: '92Mi' },
  'platform-system/platform-apiserver-0': { cpu: '70m', memory: '110Mi' },
  'platform-system/platform-controller-0': { cpu: '50m', memory: '84Mi' },
  'team-a/web-0': { cpu: '30m', memory: '64Mi' },
  'team-a/web-2': { cpu: '60m', memory: '100Mi' },
  'team-a/frontend-0': { cpu: '80m', memory: '128Mi' },
  'team-b/frontend-0': { cpu: '75m', memory: '120Mi' },
  'dev/frontend-0': { cpu: '90m', memory: '136Mi' },
  // Stale metrics sample for terminated pod (Overview must ignore)
  'dev/dev-setup-job': { cpu: '500m', memory: '1Gi' },
};

function current() {
  return sessionStorage.getItem('mock.user');
}

function identity(user: string) {
  return {
    user: {
      username: user,
      groups:
        user === 'admin'
          ? ['akuma:admins']
          : user === 'dev'
            ? ['akuma:dev-admin']
            : ['akuma:team-a-dev'],
    },
    csrfToken: sessionStorage.getItem('mock.token'),
  };
}

function accessibleProjects(user: string) {
  return user === 'admin' ? teams : user === 'dev' ? ['dev'] : user === 'alice' ? ['team-a'] : [];
}

const readVerbs = ['get', 'list', 'watch'];
const devWritable = new Set([
  'pods',
  'deployments',
  'widgets',
  'catalogreleases',
  'horizontalpodautoscalers',
  'persistentvolumeclaims',
  'configmaps',
  'secrets',
  'ingresses',
  'services',
  'networkpolicies',
]);

function rules(user: string, namespace?: string) {
  if (user === 'admin') return [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }];
  if (!namespace) {
    return [{ apiGroups: ['catalog.akuma.io'], resources: ['catalogtemplates', 'catalogchartdetails'], verbs: readVerbs }];
  }
  if (!accessibleProjects(user).includes(namespace)) return [];
  return resources
    .filter((r) => r.namespaced && (user !== 'alice' || r.name !== 'secrets'))
    .map((r) => ({
      apiGroups: [r.group],
      resources:
        r.name === 'pods'
          ? ['pods', 'pods/log', ...(user === 'dev' ? ['pods/exec'] : [])]
          : r.name === 'deployments' && user === 'dev'
            ? ['deployments', 'deployments/scale']
            : [r.name],
      verbs: user === 'dev' && devWritable.has(r.name) ? r.verbs : readVerbs,
    }));
}

function allowed(user: string, access: Access) {
  return rules(user, access.namespace).some((rule) => matches(rule, access));
}

function target(path: string) {
  const namespace = path.match(/\/namespaces\/([^/]+)/)?.[1];
  for (const r of resources) {
    if (r.namespaced && !namespace) {
      const clusterCollection = prefix(r) + '/' + r.name;
      if (path === clusterCollection) {
        return {
          r,
          p: clusterCollection,
          group: r.group,
          resource: r.name,
          namespace: undefined,
          name: undefined,
          subresource: undefined,
        };
      }
      continue;
    }
    const p = collection(r, namespace ?? '');
    if (path !== p && !path.startsWith(p + '/')) continue;
    const [, name, subresource] = path.slice(p.length).split('/');
    if (r.name === 'namespaces' && subresource) continue;
    return {
      r,
      p,
      group: r.group,
      resource: r.name,
      namespace: r.namespaced ? namespace : undefined,
      name,
      subresource,
    };
  }
}

function mergePatch(value: any, patch: any): any {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const result = value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
  for (const [key, change] of Object.entries(patch)) {
    if (change === null) delete result[key];
    else Object.defineProperty(result, key, {
      value: mergePatch(Object.hasOwn(result, key) ? result[key] : undefined, change),
      writable: true, configurable: true, enumerable: true
    });
  }
  return result;
}

const attempts = new Map<string, { count: number; since: number }>();

export const handlers = [
  http.all('/auth/:op', async ({ request, params }) => {
    const user = current();
    if (params.op === 'login') {
      const b = (await request.json()) as any;
      const attempt = attempts.get(b.username);
      if (attempt && Date.now() - attempt.since < 30000 && attempt.count >= 5)
        return HttpResponse.json(
          { error: 'Too many attempts' },
          { status: 429, headers: { 'Retry-After': '30' } },
        );
      if (!credentials.has(b.username) || credentials.get(b.username) !== b.password) {
        const recent =
          attempt && Date.now() - attempt.since < 30000 ? attempt : { count: 0, since: Date.now() };
        recent.count++;
        attempts.set(b.username, recent);
        return fail(401, 'Invalid username or password');
      }
      attempts.delete(b.username);
      sessionStorage.setItem('mock.user', b.username);
      sessionStorage.setItem('mock.token', crypto.randomUUID());
      return json(identity(b.username));
    }
    if (!user) return fail(401, 'Sign in required');
    if (params.op === 'logout') {
      if (request.headers.get('X-CSRF-Token') !== identity(user).csrfToken)
        return fail(403, 'CSRF token required');
      sessionStorage.removeItem('mock.user');
      sessionStorage.removeItem('mock.token');
      return json({});
    }
    return json(identity(user));
  }),
  http.all(base + '/*', async ({ request }) => {
    const url = new URL(request.url),
      path = url.pathname.slice(base.length),
      method = request.method,
      user = current();
    if (!user) return fail(401, 'Sign in required');
    if (method !== 'GET' && request.headers.get('X-CSRF-Token') !== identity(user).csrfToken)
      return fail(403, 'CSRF token required');
    const body = method === 'GET' ? {} : ((await request.clone().json().catch(() => ({}))) as any);
    if (path === '/version' && method === 'GET') {
      return json({
        major: '1',
        minor: '37',
        gitVersion: 'v1.37.0',
        platform: 'linux/amd64',
      });
    }
    if (path === '/apis/metrics.k8s.io/v1beta1/nodes' && method === 'GET') {
      if (!allowed(user, { group: 'metrics.k8s.io', resource: 'nodes', verb: 'list' }))
        return fail(403, 'Access denied');
      return json({
        kind: 'NodeMetricsList',
        apiVersion: 'metrics.k8s.io/v1beta1',
        items: [
          { metadata: { name: 'worker-1' }, usage: { cpu: '650m', memory: '1120Mi' } },
          { metadata: { name: 'worker-2' }, usage: { cpu: '380m', memory: '680Mi' } },
        ],
      });
    }
    const podMetricsMatch = path.match(
      /^\/apis\/metrics\.k8s\.io\/v1beta1(?:\/namespaces\/([^/]+))?\/pods$/,
    );
    if (podMetricsMatch && method === 'GET') {
      const ns = podMetricsMatch[1];
      if (
        !allowed(user, {
          group: 'metrics.k8s.io',
          resource: 'pods',
          namespace: ns,
          verb: 'list',
        })
      ) {
        return fail(403, 'Access denied');
      }
      const items = Object.entries(podMetricsSamples)
        .filter(([key]) => !ns || key.startsWith(`${ns}/`))
        .map(([key, usage]) => {
          const [podNs, podName] = key.split('/');
          return {
            metadata: { name: podName, namespace: podNs },
            containers: [{ name: 'main', usage }],
          };
        });
      return json({
        kind: 'PodMetricsList',
        apiVersion: 'metrics.k8s.io/v1beta1',
        items,
      });
    }
    if (path === projects)
      return json({
        items: accessibleProjects(user).map((name) => ({ metadata: { name } })),
      });
    if (path === me) {
      const key = 'mock.preference.' + user;
      if (method === 'PUT') {
        const theme = localStorage.getItem(key) === null ? 'dark' : 'system';
        localStorage.setItem(key, JSON.stringify({ theme, ...body.preference }));
      }
      return json({
        username: user,
        preference: JSON.parse(localStorage.getItem(key) || '{"theme":"dark"}'),
      });
    }
    if (path === passwords) {
      const s = body.spec;
      if (s.username === user ? credentials.get(user) !== s.currentPassword : user !== 'admin')
        return fail(403, 'Password change denied');
      credentials.set(s.username, s.newPassword);
      return json({ status: 'Success' }, 201);
    }
    if (path.endsWith('/selfsubjectaccessreviews'))
      return json({
        status: { allowed: allowed(user, body.spec.resourceAttributes) },
      });
    if (path.endsWith('/selfsubjectrulesreviews'))
      return json({
        status: { resourceRules: rules(user, body.spec.namespace) },
      });
    if (path === '/apis' || path === '/api') {
      const groups = [
        ...new Set(resources.filter((r) => !!r.group === (path === '/apis')).map((r) => r.group)),
      ];
      if (request.headers.get('accept')?.includes('APIGroupDiscoveryList'))
        return json({
          kind: 'APIGroupDiscoveryList',
          items: groups.map((group) => {
            const groupResources = resources
              .filter((r) => r.group === group)
              .map((r) => ({
                resource: r.name,
                responseKind: { kind: r.kind },
                scope: r.namespaced ? 'Namespaced' : 'Cluster',
                verbs: r.verbs,
              }));
            const preferredVersion = resources.find((r) => r.group === group)!.version;
            const versions = [
              { version: preferredVersion, resources: groupResources },
              ...(group === 'demo.io'
                ? [{ version: 'v1beta1', resources: groupResources }]
                : []),
            ];
            return {
              metadata: { name: group },
              versions,
            };
          }),
        });
      return json({
        groups: groups.map((g) => {
          const preferred = g + '/' + resources.find((r) => r.group === g)!.version;
          return {
            name: g,
            preferredVersion: { groupVersion: preferred },
            versions: [
              { groupVersion: preferred },
              ...(g === 'demo.io' ? [{ groupVersion: 'demo.io/v1beta1' }] : []),
            ],
          };
        }),
        versions: ['v1'],
      });
    }
    const group = resources.filter((r) => prefix(r) === path);
    if (group.length) return json({ resources: group });
    if (path === '/openapi/v3')
      return json({
        paths: Object.fromEntries(
          resources.map((r) => [
            prefix(r).slice(1),
            { serverRelativeURL: '/openapi/v3' + prefix(r) },
          ]),
        ),
      });
    if (path.startsWith('/openapi/v3/')) return json({ openapi: '3.0.0', paths: {} });
    const match = target(path);
    if (match) {
      const { r, p, name, subresource: sub, namespace } = match;
      const verb =
        method === 'GET'
          ? name
            ? 'get'
            : 'list'
          : ({ POST: 'create', PUT: 'update', PATCH: 'patch', DELETE: 'delete' } as Record<
              string,
              string
            >)[method];
      if (!verb || !allowed(user, { ...match, verb })) return fail(403, 'Access denied');
      if (sub === 'log') {
        let timer: ReturnType<typeof setInterval>;
        const stream = new ReadableStream({
          start(c) {
            const tick = () =>
              c.enqueue(new TextEncoder().encode(new Date().toISOString() + ' Request completed\n'));
            tick();
            timer = setInterval(tick, 750);
            request.signal.addEventListener('abort', () => clearInterval(timer));
          },
          cancel() {
            clearInterval(timer);
          },
        });
        return new HttpResponse(stream);
      }
      const key = p + '/' + (name || body.metadata?.name),
        existing = objects.get(key);
      if (method === 'GET' && !name) {
        const items =
          r.namespaced && !namespace
            ? [...objects.entries()]
                .filter(([k]) => {
                  const pref = prefix(r) + '/namespaces/';
                  if (!k.startsWith(pref)) return false;
                  const rest = k.slice(pref.length).split('/');
                  return rest.length === 3 && rest[1] === r.name;
                })
                .map(([, o]) => o)
            : [...objects.entries()].filter(([k]) => k.startsWith(p + '/')).map(([, o]) => o);
        if (r.name === 'secrets') {
          // Only the projection that carries no object is served, so a full Secret list fails visibly.
          if (request.headers.get('accept') !== 'application/json;as=Table;v=v1;g=meta.k8s.io' || url.searchParams.get('includeObject') !== 'None')
            return fail(406, 'Secrets are listed only as a table without objects');
          return json({
            kind: 'Table', apiVersion: 'meta.k8s.io/v1', metadata: { resourceVersion: String(rv) },
            columnDefinitions: ['Name', 'Type', 'Data', 'Age'].map(name => ({ name })),
            rows: items.map(o => ({ cells: [o.metadata.name, o.type, Object.keys(o.data ?? {}).length, '1h'], object: null }))
          });
        }
        return json(
          request.headers.get('accept')?.includes('as=Table')
            ? {
                kind: 'Table',
                metadata: { resourceVersion: String(rv) },
                columnDefinitions: [{ name: 'Name' }, { name: 'Version' }],
                rows: items.map((o) => ({
                  cells: [o.metadata.name, o.metadata.resourceVersion],
                  object: o,
                })),
              }
            : { items, metadata: { resourceVersion: String(rv) } },
        );
      }
      if (method === 'GET') return existing ? json(existing) : fail(404, 'Not found');
      if (r.namespaced && !namespace) return fail(405, 'A namespace is required for writes');
      if (namespace && ['POST', 'PUT'].includes(method)) {
        if (body.metadata?.namespace && body.metadata.namespace !== namespace) return fail(400, 'Namespace does not match the request URL');
        if (body.metadata) body.metadata.namespace = namespace;
      }
      if (method === 'PUT' && body.metadata?.name !== name) return fail(400, 'Name does not match the request URL');
      if (
        (method === 'POST' && existing) ||
        (method === 'PUT' && existing?.metadata.resourceVersion !== body.metadata?.resourceVersion)
      )
        return fail(409, 'Conflict: reload the object before saving');
      if (method !== 'POST' && !existing) return fail(404, 'Not found');
      if (
        method === 'DELETE' &&
        body?.preconditions?.uid &&
        existing?.metadata?.uid &&
        existing.metadata.uid !== body.preconditions.uid
      ) {
        return fail(409, 'Conflict: resource UID does not match preconditions');
      }
      if (method === 'POST' && !/^[a-z0-9][-a-z0-9.]*$/.test(body.metadata?.name || ''))
        return fail(422, 'Invalid name');
      let obj: any;
      if (method === 'DELETE') {
        obj = existing;
      } else if (method === 'PATCH' && Array.isArray(body)) {
        obj = structuredClone(existing);
        for (const op of body) {
          if (op.op === 'test' && op.path === '/metadata/generation' && obj.metadata.generation !== op.value) {
            return fail(422, 'The object was changed by someone else');
          }
          if ((op.op === 'add' || op.op === 'replace') && typeof op.path === 'string' && op.path.startsWith('/spec/')) {
            obj.spec ??= {};
            obj.spec[op.path.slice('/spec/'.length)] = op.value;
          }
        }
        obj.metadata.generation = (obj.metadata.generation ?? 1) + 1;
        if (r.name === 'catalogreleases') {
          obj.status = {
            phase: 'Ready',
            conditions: [{ type: 'Ready', status: 'True', reason: 'Deployed', observedGeneration: obj.metadata.generation }],
          };
        }
      } else if (method === 'PATCH') {
        obj = mergePatch(existing, body);
        if (r.name === 'catalogsources') {
          obj.metadata.generation = (obj.metadata.generation ?? 1) + 1;
        }
      } else {
        obj = body;
      }
      obj.metadata.resourceVersion = String(++rv);
      if (method === 'POST' && !obj.metadata.uid) obj.metadata.uid = `${r.name}-${++rv}`;
      if (method === 'POST' && !obj.metadata.generation) obj.metadata.generation = 1;
      if (method === 'POST' && r.name === 'catalogreleases') {
        obj.status = {
          phase: 'Ready',
          conditions: [{ type: 'Ready', status: 'True', reason: 'Deployed', observedGeneration: obj.metadata.generation }],
        };
      }
      if (r.name === 'catalogsources' && (method === 'POST' || method === 'PATCH')) {
        const srcName = obj.metadata.name;
        const srcGen = obj.metadata.generation ?? 1;
        obj.status = {
          lastSyncTime: obj.status?.lastSyncTime,
          templateCount: obj.status?.templateCount ?? 0,
          conditions: [{ type: 'Syncing', status: 'True', reason: 'Syncing', observedGeneration: srcGen }],
        };
        setTimeout(() => {
          const cur = objects.get(key);
          if (!cur || cur.metadata.generation !== srcGen) return;
          const repoUrl = String(cur.spec?.url || '');
          const bad = /404|bad-yaml|unreachable/.test(repoUrl);
          if (bad) {
            cur.status = {
              lastSyncTime: cur.status?.lastSyncTime,
              templateCount: cur.status?.templateCount ?? 0,
              conditions: [
                { type: 'Syncing', status: 'False', reason: 'Failed', observedGeneration: srcGen },
                {
                  type: 'Ready',
                  status: 'False',
                  reason: repoUrl.includes('404') ? 'NotFound' : 'InvalidIndex',
                  message: repoUrl.includes('404')
                    ? 'Repository index.yaml returned 404 Not Found'
                    : 'Failed to parse index.yaml: invalid YAML document',
                  observedGeneration: srcGen,
                },
              ],
            };
          } else {
            const chartName = `${srcName}-app`;
            const tplName = `${srcName}-app-1-0-0`;
            const dtlName = `${srcName}-${chartName}`;
            putObj('catalogtemplates', '', {
              metadata: { name: tplName, uid: `tpl-${tplName}` },
              spec: {
                sourceName: srcName,
                chart: chartName,
                version: '1.0.0',
                digest: '9'.repeat(64),
                displayName: `${cur.spec.displayName} App`,
                category: 'Application',
                description: `Synced from ${cur.spec.displayName}.`,
                appVersion: '1.0.0',
                created: new Date().toISOString(),
                detailRef: dtlName,
              },
            });
            putObj('catalogchartdetails', '', {
              metadata: { name: dtlName, uid: `dtl-${dtlName}` },
              spec: {
                sourceName: srcName,
                chart: chartName,
                version: '1.0.0',
                digest: '9'.repeat(64),
                readme: `# ${cur.spec.displayName} App\n\nSynchronized automatically.`,
                defaultValues: 'enabled: true\n',
              },
            });
            const count = [...objects.values()].filter(
              (o) => o.kind === 'CatalogTemplate' && o.spec?.sourceName === srcName,
            ).length;
            cur.status = {
              lastSyncTime: new Date().toISOString(),
              templateCount: count,
              conditions: [
                { type: 'Syncing', status: 'False', reason: 'Idle', observedGeneration: srcGen },
                { type: 'Ready', status: 'True', reason: 'Synced', observedGeneration: srcGen },
              ],
            };
          }
          cur.metadata.resourceVersion = String(++rv);
        }, 120);
      }
      if (r.name === 'secrets' && obj.stringData) {
        for (const [key, value] of Object.entries(obj.stringData)) (obj.data ??= {})[key] = btoa(String(value));
        delete obj.stringData;
      }
      if (method === 'POST' && r.name.startsWith('persistentvolume'))
        obj.status ??= { phase: r.name === 'persistentvolumes' ? 'Available' : 'Pending' };
      if (method === 'DELETE') {
        objects.delete(key);
        if (r.name === 'users' && name) credentials.delete(name);
        if (r.name === 'catalogsources' && name) {
          for (const [objKey, candidate] of [...objects.entries()]) {
            if (
              (candidate.kind === 'CatalogTemplate' || candidate.kind === 'CatalogChartDetail') &&
              candidate.spec?.sourceName === name
            ) {
              objects.delete(objKey);
            }
          }
        }
      } else objects.set(key, obj);
      const event = { type: method === 'DELETE' ? 'DELETED' : method === 'POST' ? 'ADDED' : 'MODIFIED', object: obj };
      watchers.forEach(fn => {
        fn(p, event);
        if (namespace) fn(prefix(r) + '/' + r.name, event);
      });
      return json(obj, method === 'POST' ? 201 : 200);
    }
    return fail(404, 'Unknown resource');
  }),
  ws.link(location.origin.replace(/^http/, 'ws') + '/ws/watch').addEventListener('connection', ({ client }) => {
    const subs = new Map<string, string>();
    client.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.action === 'unsubscribe') {
        subs.delete(m.id);
        return;
      }
      const user = current();
      if (!user) {
        client.close(1008);
        return;
      }
      watchPaths.push(m.path);
      const resource = target(m.path);
      if (!resource || resource.name || !allowed(user, { ...resource, verb: 'watch' })) {
        client.send(
          JSON.stringify({
            id: m.id,
            event: { type: 'ERROR', object: { code: 403, message: 'Access denied' } },
          }),
        );
        return;
      }
      if (m.resourceVersion && Number(m.resourceVersion) < rv) {
        client.send(JSON.stringify({ id: m.id, event: { type: 'ERROR', object: { code: 410 } } }));
        return;
      }
      subs.set(m.id, m.path);
    });
    const notify = (path: string, event: any) => {
      for (const [id, p] of subs) if (path === p) client.send(JSON.stringify({ id, event }));
    };
    watchers.add(notify);
    client.addEventListener('close', () => watchers.delete(notify));
  }),
  ws.link(location.origin.replace(/^http/, 'ws') + base + '/*/exec').addEventListener('connection', ({ client }) => {
    const user = current();
    const resource = target(new URL(client.url).pathname.slice(base.length));
    if (
      !user ||
      !resource ||
      resource.resource !== 'pods' ||
      resource.subresource !== 'exec' ||
      !allowed(user, { ...resource, verb: 'create' })
    ) {
      client.close(1008);
      return;
    }
    let line = '';
    client.send(Uint8Array.from([1, ...new TextEncoder().encode('Mock terminal\r\n$ ')]));
    client.addEventListener('message', async (e) => {
      const bytes = new Uint8Array(
        e.data instanceof Blob ? await e.data.arrayBuffer() : (e.data as ArrayBuffer),
      );
      if (bytes[0] === 0) {
        const input = new TextDecoder().decode(bytes.slice(1));
        let output = '';
        for (const key of input) {
          if (key === '\r' || key === '\n') {
            const command = line.trim();
            output +=
              '\r\n' +
              (command.startsWith('echo ')
                ? command.slice(5)
                : command === 'pwd'
                  ? '/app'
                  : command
                    ? 'Command unavailable in mock terminal'
                    : '') +
              '\r\n$ ';
            line = '';
          } else {
            line += key;
            output += key;
          }
        }
        client.send(Uint8Array.from([1, ...new TextEncoder().encode(output)]));
      }
    });
  }),
];

interface MockEvent {
  uid: string; name: string; namespace: string; type?: string; reason?: string; message: string;
  timestamp?: string; objectKind?: string; objectName?: string;
  timeField?: 'eventTime' | 'lastTimestamp' | 'firstTimestamp' | 'creationTimestamp' | 'series';
}
function addEvent(event: MockEvent) {
  const timestamp = event.timestamp || new Date().toISOString();
  const field = event.timeField || 'lastTimestamp';
  putObj('events', event.namespace, {
    metadata: { name: event.name, uid: event.uid, ...(field === 'creationTimestamp' ? { creationTimestamp: timestamp } : {}) },
    ...(field === 'series' ? { series: { count: 1, lastObservedTime: timestamp } }
      : field !== 'creationTimestamp' ? { [field]: timestamp } : {}),
    type: event.type || 'Normal',
    reason: event.reason || 'Updated',
    message: event.message,
    count: 1,
    involvedObject: { kind: event.objectKind || 'Pod', name: event.objectName || 'frontend-0', namespace: event.namespace }
  });
}
export async function start() {
  (window as any).__akumaMock = {
    watchPaths,
    addEvent,
    addEvents(events: MockEvent[], replace = false) {
      if (replace) for (const key of objects.keys()) {
        if (/^\/api\/v1\/namespaces\/[^/]+\/events\//.test(key)) objects.delete(key);
      }
      events.forEach(addEvent);
    }
  };
  await setupWorker(...handlers).start({
    onUnhandledRequest: 'bypass',
    quiet: true // The request log prints response bodies, which include Secret values.
  });
}
