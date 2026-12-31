import { describe, expect, it } from 'vitest';
import {
  indexDeploymentChildren, deploymentStatus, hpaConditions, hpaMetrics, hpasFor, podReady, podRestarts, podStatus, sumPodUsage,
  type Deployment, type Hpa, type Metric, type PodObject
} from './data';

const meta = (name: string, namespace = 'a') => ({ name, namespace, uid: namespace + name });
const parent: Deployment = { metadata: { ...meta('web'), generation: 2 }, spec: { replicas: 2 } };
const owner = (uid: string, controller = true) => ({ uid, controller });

describe('workload summaries', () => {
  it('prioritizes pod reasons and includes restartable init containers', () => {
    const pod: PodObject = {
      metadata: meta('web-0'), spec: { containers: [{ name: 'app' }], initContainers: [{ name: 'sidecar', restartPolicy: 'Always' }] },
      status: {
        phase: 'Running', containerStatuses: [{ name: 'app', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } }, restartCount: 3 }],
        initContainerStatuses: [{ name: 'sidecar', ready: true, state: { running: {} }, restartCount: 2 }]
      }
    };
    expect(podStatus(pod)).toBe('CrashLoopBackOff');
    expect(podReady(pod)).toBe('1/2');
    expect(podRestarts(pod)).toBe(5);
    expect(podStatus({ ...pod, metadata: { ...pod.metadata, deletionTimestamp: 'now' } })).toBe('Terminating');
    expect(podStatus({ ...pod, status: { ...pod.status, initContainerStatuses: [{ name: 'sidecar', state: { waiting: { reason: 'ImagePullBackOff' } } }] } })).toBe('Init:ImagePullBackOff');
    expect(podStatus({ metadata: meta('evicted'), status: { phase: 'Failed', reason: 'Evicted' } })).toBe('Evicted');
  });

  it('checks generations and precedence for deployment status', () => {
    const complete = { ...parent, status: { observedGeneration: 2, updatedReplicas: 2, availableReplicas: 2 } };
    expect(deploymentStatus(complete)).toBe('Available');
    expect(deploymentStatus({ ...complete, status: { ...complete.status, observedGeneration: 1 } })).toBe('Progressing');
    expect(deploymentStatus({ ...parent, spec: { paused: true } })).toBe('Paused');
    expect(deploymentStatus({ ...parent, spec: { replicas: 0, paused: true } })).toBe('Scaled to zero');
    expect(deploymentStatus({ ...complete, status: { ...complete.status, conditions: [{ type: 'Progressing', status: 'False', reason: 'ProgressDeadlineExceeded' }] } })).toBe('Failed');
    expect(deploymentStatus({ ...complete, metadata: { ...complete.metadata, deletionTimestamp: 'now' } })).toBe('Terminating');
  });

  it('uses controller UIDs for ownership and counts only active pods with usage', () => {
    const matching = { metadata: { ...meta('rs'), ownerReferences: [owner('aweb')] } };
    const wrong = { metadata: { ...meta('web-lookalike'), ownerReferences: [owner('aweb', false)] } };
    const active = { metadata: { ...meta('p'), ownerReferences: [owner('ars')] } };
    const missing = { metadata: { ...meta('missing'), ownerReferences: [owner('ars')] } };
    const ended = { metadata: { ...meta('ended'), ownerReferences: [owner('ars')] }, status: { phase: 'Succeeded' } };
    const other = { metadata: { ...meta('p', 'b'), ownerReferences: [owner('ars')] } };
    const result = indexDeploymentChildren([wrong, matching], [active, missing, ended, other])(parent);
    expect(result).toEqual({ sets: [matching], pods: [active, missing, ended] });
    expect(sumPodUsage(result.pods, { available: true, byPod: {
      'a/p': { cpuNanoCores: 100, memoryBytes: 10 }, 'a/ended': { cpuNanoCores: 500, memoryBytes: 50 }
    } })).toEqual({ cpu: 100, memory: 10, count: 1, total: 2 });
    expect(sumPodUsage(result.pods)).toMatchObject({ cpu: null, memory: null });
  });

  it('pairs all metric types by identity and reports missing samples and scaling conditions', () => {
    const targets: Metric[] = [
      { type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 80 } } },
      { type: 'ContainerResource', containerResource: { name: 'cpu', container: 'sidecar', target: { type: 'AverageValue', averageValue: '200m' } } },
      { type: 'Pods', pods: { metric: { name: 'requests' }, target: { type: 'AverageValue', averageValue: '10' } } },
      { type: 'Object', object: { metric: { name: 'hits' }, target: { type: 'Value', value: '50' } } },
      { type: 'External', external: { metric: { name: 'queue' }, target: { type: 'Value', value: '8' } } }
    ];
    const hpa: Hpa = {
      metadata: meta('hpa'), spec: { metrics: targets, scaleTargetRef: { apiVersion: 'apps/v1', kind: 'Deployment', name: 'web' } },
      status: {
        currentMetrics: [
          { type: 'External', external: { metric: { name: 'queue' }, current: { value: '3' } } },
          { type: 'Object', object: { metric: { name: 'hits' }, current: { value: '20' } } },
          { type: 'Pods', pods: { metric: { name: 'requests' }, current: { averageValue: '5' } } },
          { type: 'ContainerResource', containerResource: { name: 'cpu', container: 'app', current: { averageValue: '20m' } } },
          { type: 'Resource', resource: { name: 'cpu', current: { averageUtilization: 60 } } }
        ],
        conditions: [{ type: 'AbleToScale', status: 'False', reason: 'FailedGetScale' }, { type: 'ScalingLimited', status: 'True', reason: 'TooManyReplicas' }]
      }
    };
    expect(hpaMetrics(hpa)).toEqual(['CPU 60% / 80%', 'cpu (sidecar) Unknown / 200m', 'requests 5 / 10', 'hits 20 / 50', 'queue 3 / 8']);
    expect(hpaConditions(hpa)).toEqual(['FailedGetScale', 'Limited: TooManyReplicas']);
    expect(hpasFor(parent, [{ ...hpa, metadata: meta('hpa', 'b') }, hpa])).toEqual([hpa]);
  });
});
