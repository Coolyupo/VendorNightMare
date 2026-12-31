import { useState } from 'react';
import { formatCpu, formatMemory } from '../../api/quantity';
import { EventsPanel } from '../../components/EventsPanel';
import { describeState, formatAge, objectKey, podReady, podRestarts, pods, podStatus, type PodObject, type WorkloadTabProps } from './data';
import { CreateResource, Details, ResourceActions } from './ResourceActions';
import { useResourceList } from './useResourceList';
import { useWorkloadView, WorkloadTable } from './Workloads';

export function PodsTab({ scope, namespaces }: WorkloadTabProps) {
  const list = useResourceList<PodObject>(pods, scope);
  const { now, metrics, events } = useWorkloadView();
  const [selected, setSelected] = useState<{ key: string; name: string }>();
  const details = list.items.find(item => objectKey(item) === selected?.key);
  const cluster = scope.kind === 'cluster';
  return <section aria-label="Pods">
    <header><h2>Pods</h2><CreateResource resource={pods} {...{ scope, namespaces }} refresh={list.refetch} /></header>
    <WorkloadTable label="Pod" list={list} headers={[
      'Name', ...(cluster ? ['Namespace'] : []), 'Status', 'Ready', 'Restarts', 'Node', 'IP', 'CPU', 'Memory', 'Age', 'Actions'
    ]}>
      {list.items.map(item => {
        const key = objectKey(item);
        return <tr key={key}>
          <th scope="row"><button className="text" onClick={() => setSelected({ key, name: item.metadata.name })}>{item.metadata.name}</button></th>
          {cluster && <td>{item.metadata.namespace}</td>}
          <td className="workload-status">{podStatus(item)}</td><td>{podReady(item)}</td><td>{podRestarts(item)}</td>
          <td>{item.spec?.nodeName ?? '—'}</td><td>{item.status?.podIP ?? '—'}</td>
          <td>{formatCpu(metrics?.byPod[key]?.cpuNanoCores)}</td><td>{formatMemory(metrics?.byPod[key]?.memoryBytes)}</td>
          <td>{formatAge(item.metadata.creationTimestamp, now)}</td>
          <td><ResourceActions key={item.metadata.uid} resource={pods} item={item} scope={scope} refresh={list.refetch} pod={!!item.spec?.containers?.length} /></td>
        </tr>;
      })}
    </WorkloadTable>
    {selected && <Details title={'Pod · ' + selected.name} close={() => setSelected(undefined)}>
      {details ? <>
        <h3>Containers</h3>
        <WorkloadTable label="Containers" headers={['Name', 'Type', 'State', 'Restarts', 'Last termination']}>
          {([['Init', details.spec?.initContainers, details.status?.initContainerStatuses],
            ['App', details.spec?.containers, details.status?.containerStatuses]] as const).flatMap(([kind, specs, statuses]) =>
            (specs ?? []).map(container => {
              const status = statuses?.find(item => item.name === container.name);
              return <tr key={kind + ':' + container.name}><td>{container.name}</td><td>{kind}</td>
                <td className="workload-status">{describeState(status?.state)}</td><td>{status?.restartCount ?? 0}</td>
                <td>{describeState(status?.lastState?.terminated ? status.lastState : undefined)}</td></tr>;
            }))}
        </WorkloadTable>
        <EventsPanel {...events} title="Pod events" showNamespace={false} target={{ ...details.metadata, kind: 'Pod' }} />
      </> : <p>This pod is no longer in the list.</p>}
    </Details>}
  </section>;
}
