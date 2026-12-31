import { useMemo, useState } from 'react';
import { Pagination, usePagination } from '../../components/Pagination';
import { formatCpu, formatMemory } from '../../api/quantity';
import {
  autoscalers, deploymentImages, indexDeploymentChildren, deployments, deploymentStatus, desiredReplicas, formatAge,
  hpaMetrics, hpasFor, objectKey, pods, podStatus, replicaSets, sumPodUsage,
  type Deployment, type Hpa, type PodObject, type ReplicaSet, type WorkloadTabProps
} from './data';
import { CreateResource, Details, ResourceActions } from './ResourceActions';
import { useResourceList } from './useResourceList';
import { useWorkloadView, WorkloadTable } from './Workloads';

const tones: Record<ReturnType<typeof deploymentStatus>, string> = {
  Available: 'healthy', Progressing: 'degraded', Paused: 'degraded', Failed: 'down', Terminating: 'neutral', 'Scaled to zero': 'neutral'
};

export function DeploymentsTab({ scope, namespaces }: WorkloadTabProps) {
  const list = useResourceList<Deployment>(deployments, scope);
  const sets = useResourceList<ReplicaSet>(replicaSets, scope);
  const podList = useResourceList<PodObject>(pods, scope);
  const childrenFor = useMemo(() => indexDeploymentChildren(sets.items, podList.items), [sets.items, podList.items]);
  const hpas = useResourceList<Hpa>(autoscalers, scope);
  const hpaKnown = !hpas.isLoading && !hpas.error;
  const { now, metrics, search } = useWorkloadView();
  const term = search.trim().toLowerCase();
  const matching = term
    ? list.items.filter(item => [item.metadata.name, ...deploymentImages(item)].some(text => text.toLowerCase().includes(term)))
    : list.items;
  const pager = usePagination(matching, 6, JSON.stringify([scope, term]));
  const [selected, setSelected] = useState<{ key: string; name: string }>();
  const details = list.items.find(item => objectKey(item) === selected?.key);
  const graph = details && childrenFor(details);
  const cluster = scope.kind === 'cluster';
  return <section aria-label="Deployments">
    <header><div><h2>Deployments</h2><p className="section-hint">Rollout health, autoscaling and Pod usage.</p></div><CreateResource resource={deployments} {...{ scope, namespaces }} refresh={list.refetch} /></header>
    <WorkloadTable label="Deployments" list={list} headers={[
      'Deployment', ...(cluster ? ['Namespace'] : []), 'Health & Ready', 'HPA Policy', 'CPU / Memory', 'Age', 'SRE Actions'
    ]}>
      {pager.items.map(item => {
        const key = objectKey(item);
        const autoscaling = hpasFor(item, hpas.items);
        const status = deploymentStatus(item);
        const images = deploymentImages(item);
        const usage = sumPodUsage(childrenFor(item).pods, metrics);
        return <tr key={key}>
          <th scope="row"><button className="text" onClick={() => setSelected({ key, name: item.metadata.name })}>{item.metadata.name}</button>
            {images.length > 0 && <div className="workload-images">{images.map(image => <div key={image}>{image}</div>)}</div>}</th>
          {cluster && <td>{item.metadata.namespace}</td>}
          <td className="workload-status"><span className={'status-badge status-' + tones[status]}>{status}</span> <span>{item.status?.readyReplicas ?? 0}/{desiredReplicas(item)}</span>
            <div className="workload-sub">{item.status?.updatedReplicas ?? 0} updated · {item.status?.availableReplicas ?? 0} available</div></td>
          <td className="workload-metrics">{!hpaKnown ? (hpas.error ? 'Unavailable' : 'Loading…') : autoscaling.length ? autoscaling.map(hpa => (
            <div key={objectKey(hpa)}><strong>{hpa.metadata.name}</strong><div>{hpa.status?.currentReplicas ?? '—'} replicas · {hpa.spec?.minReplicas ?? 1}–{hpa.spec?.maxReplicas ?? '—'}</div>
              {hpaMetrics(hpa).map((metric, i) => <div key={i}>{metric}</div>)}</div>
          )) : '—'}</td>
          <td className="workload-status mono">{usage.count ? `${formatCpu(usage.cpu)} · ${formatMemory(usage.memory)}` : '—'}
            {usage.count > 0 && usage.count < usage.total && <div className="workload-sub">{usage.count} of {usage.total} pods</div>}</td>
          <td>{formatAge(item.metadata.creationTimestamp, now)}</td>
          <td><ResourceActions key={item.metadata.uid} resource={deployments} item={item} scope={scope} refresh={list.refetch}
            scale={{ deployment: item, hpas: autoscaling, known: hpaKnown }} /></td>
        </tr>;
      })}
    </WorkloadTable>
    {!list.isLoading && !list.error && !matching.length && <p className="section-hint">{term ? 'No deployments match the current filter.' : 'No deployments found.'}</p>}
    <Pagination pager={pager} label="Deployments" noun="deployments" sizes={[6, 12, 24]} />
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
