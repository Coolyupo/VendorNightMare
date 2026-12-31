import { useMemo, useState } from 'react';
import { formatCpu, formatMemory } from '../../api/quantity';
import {
  autoscalers, indexDeploymentChildren, deployments, deploymentStatus, desiredReplicas, formatAge,
  hpaMetrics, hpasFor, objectKey, pods, podStatus, replicaSets, sumPodUsage,
  type Deployment, type Hpa, type PodObject, type ReplicaSet, type WorkloadTabProps
} from './data';
import { CreateResource, Details, ResourceActions } from './ResourceActions';
import { useResourceList } from './useResourceList';
import { useWorkloadView, WorkloadTable } from './Workloads';

export function DeploymentsTab({ scope, namespaces }: WorkloadTabProps) {
  const list = useResourceList<Deployment>(deployments, scope);
  const sets = useResourceList<ReplicaSet>(replicaSets, scope);
  const podList = useResourceList<PodObject>(pods, scope);
  const childrenFor = useMemo(() => indexDeploymentChildren(sets.items, podList.items), [sets.items, podList.items]);
  const hpas = useResourceList<Hpa>(autoscalers, scope);
  const hpaKnown = !hpas.isLoading && !hpas.error;
  const { now, metrics } = useWorkloadView();
  const [selected, setSelected] = useState<{ key: string; name: string }>();
  const details = list.items.find(item => objectKey(item) === selected?.key);
  const graph = details && childrenFor(details);
  const cluster = scope.kind === 'cluster';
  return <section aria-label="Deployments">
    <header><h2>Deployments</h2><CreateResource resource={deployments} {...{ scope, namespaces }} refresh={list.refetch} /></header>
    <WorkloadTable label="Deployments" list={list} headers={[
      'Name', ...(cluster ? ['Namespace'] : []), 'Status', 'Ready', 'Up-to-date', 'Available', 'HPA', 'CPU', 'Memory', 'Age', 'Actions'
    ]}>
      {list.items.map(item => {
        const key = objectKey(item);
        const autoscaling = hpasFor(item, hpas.items);
        const usage = sumPodUsage(childrenFor(item).pods, metrics);
        return <tr key={key}>
          <th scope="row"><button className="text" onClick={() => setSelected({ key, name: item.metadata.name })}>{item.metadata.name}</button></th>
          {cluster && <td>{item.metadata.namespace}</td>}
          <td className="workload-status">{deploymentStatus(item)}</td><td>{item.status?.readyReplicas ?? 0}/{desiredReplicas(item)}</td>
          <td>{item.status?.updatedReplicas ?? 0}</td><td>{item.status?.availableReplicas ?? 0}</td>
          <td className="workload-metrics">{!hpaKnown ? (hpas.error ? 'Unavailable' : 'Loading…') : autoscaling.length ? autoscaling.map(hpa => (
            <div key={objectKey(hpa)}><strong>{hpa.metadata.name}</strong><div>{hpa.status?.currentReplicas ?? '—'} replicas · {hpa.spec?.minReplicas ?? 1}–{hpa.spec?.maxReplicas ?? '—'}</div>
              {hpaMetrics(hpa).map((metric, i) => <div key={i}>{metric}</div>)}</div>
          )) : '—'}</td>
          <td>{formatCpu(usage.cpu)}{usage.count > 0 && usage.count < usage.total && <div>{usage.count} of {usage.total} pods</div>}</td>
          <td>{formatMemory(usage.memory)}{usage.count > 0 && usage.count < usage.total && <div>{usage.count} of {usage.total} pods</div>}</td>
          <td>{formatAge(item.metadata.creationTimestamp, now)}</td>
          <td><ResourceActions key={item.metadata.uid} resource={deployments} item={item} scope={scope} refresh={list.refetch}
            scale={{ deployment: item, hpas: autoscaling, known: hpaKnown }} /></td>
        </tr>;
      })}
    </WorkloadTable>
    {selected && <Details title={'Deployment · ' + selected.name} close={() => setSelected(undefined)}>
      {graph ? <>
        <h3>ReplicaSets</h3>
        <WorkloadTable label="ReplicaSets" list={sets} headers={['Name', 'Revision', 'Desired', 'Ready', 'Age']}>
          {graph.sets.map(item => <tr key={objectKey(item)}><td>{item.metadata.name}</td>
            <td>{item.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? '—'}</td>
            <td>{desiredReplicas(item)}</td><td>{item.status?.readyReplicas ?? 0}</td>
            <td>{formatAge(item.metadata.creationTimestamp, now)}</td></tr>)}
        </WorkloadTable>
        <h3>Pods</h3>
        <WorkloadTable label="Owned pods" list={podList} headers={['Name', 'Status']}>
          {graph.pods.map(item => <tr key={objectKey(item)}><td>{item.metadata.name}</td><td className="workload-status">{podStatus(item)}</td></tr>)}
        </WorkloadTable>
      </> : <p>This deployment is no longer in the list.</p>}
    </Details>}
  </section>;
}
