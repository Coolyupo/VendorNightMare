import { autoscalers, formatAge, hpaConditions, hpaMetrics, objectKey, type Hpa, type WorkloadTabProps } from './data';
import { CreateResource, ResourceActions } from './ResourceActions';
import { useResourceList } from './useResourceList';
import { useWorkloadView, WorkloadTable } from './Workloads';

export function AutoscalingTab({ scope, namespaces }: WorkloadTabProps) {
  const list = useResourceList<Hpa>(autoscalers, scope);
  const { now } = useWorkloadView();
  const cluster = scope.kind === 'cluster';
  return <section aria-label="Autoscaling">
    <header><h2>Autoscaling</h2><CreateResource resource={autoscalers} {...{ scope, namespaces }} refresh={list.refetch} /></header>
    <WorkloadTable label="Autoscaling" list={list} headers={[
      'Name', ...(cluster ? ['Namespace'] : []), 'Target', 'Min', 'Max', 'Current', 'Desired', 'Metrics', 'Conditions', 'Age', 'Actions'
    ]}>
      {list.items.map(item => {
        const ref = item.spec?.scaleTargetRef;
        const metrics = hpaMetrics(item);
        const conditions = hpaConditions(item);
        return <tr key={objectKey(item)}>
          <th scope="row">{item.metadata.name}</th>{cluster && <td>{item.metadata.namespace}</td>}
          <td>{ref ? ref.kind + '/' + ref.name : '—'}</td><td>{item.spec?.minReplicas ?? 1}</td><td>{item.spec?.maxReplicas ?? '—'}</td>
          <td>{item.status?.currentReplicas ?? '—'}</td><td>{item.status?.desiredReplicas ?? '—'}</td>
          <td className="workload-metrics">{metrics.length ? metrics.map((metric, i) => <div key={i}>{metric}</div>) : '—'}</td>
          <td className="workload-conditions">{conditions.length ? conditions.map((condition, i) => <div key={i}>{condition}</div>) : '—'}</td>
          <td>{formatAge(item.metadata.creationTimestamp, now)}</td>
          <td><ResourceActions key={item.metadata.uid} resource={autoscalers} item={item} scope={scope} refresh={list.refetch} /></td>
        </tr>;
      })}
    </WorkloadTable>
  </section>;
}
