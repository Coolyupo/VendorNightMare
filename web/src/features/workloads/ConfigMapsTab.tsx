import { useState } from 'react';
import { configMaps, decodeBase64, formatAge, objectKey, type ConfigMap, type WorkloadTabProps } from './data';
import { CreateResource, Details, ResourceActions } from './ResourceActions';
import { useResourceList } from './useResourceList';
import { useWorkloadView, WorkloadTable } from './Workloads';

export function ConfigMapsTab({ scope, namespaces }: WorkloadTabProps) {
  const list = useResourceList<ConfigMap>(configMaps, scope);
  const { now } = useWorkloadView();
  const [selected, setSelected] = useState<{ key: string; name: string }>();
  const details = list.items.find(item => objectKey(item) === selected?.key);
  const cluster = scope.kind === 'cluster';
  return <section aria-label="ConfigMaps">
    <header><h2>ConfigMaps</h2><CreateResource resource={configMaps} {...{ scope, namespaces }} refresh={list.refetch} /></header>
    <WorkloadTable label="ConfigMaps" list={list} headers={['Name', ...(cluster ? ['Namespace'] : []), 'Keys', 'Age', 'Actions']}>
      {list.items.map(item => {
        const key = objectKey(item);
        return <tr key={key}>
          <th scope="row"><button className="text" onClick={() => setSelected({ key, name: item.metadata.name })}>{item.metadata.name}</button></th>
          {cluster && <td>{item.metadata.namespace}</td>}
          <td>{Object.keys(item.data ?? {}).length + Object.keys(item.binaryData ?? {}).length}</td>
          <td>{formatAge(item.metadata.creationTimestamp, now)}</td>
          <td><ResourceActions key={item.metadata.uid} resource={configMaps} item={item} scope={scope} refresh={list.refetch} /></td>
        </tr>;
      })}
    </WorkloadTable>
    {selected && <Details title={'ConfigMap · ' + selected.name} close={() => setSelected(undefined)}>
      {details ? <ConfigMapKeys item={details} /> : <p>This ConfigMap is no longer in the list.</p>}
    </Details>}
  </section>;
}

function ConfigMapKeys({ item }: { item: ConfigMap }) {
  const text = Object.entries(item.data ?? {}), binary = Object.entries(item.binaryData ?? {});
  if (!text.length && !binary.length) return <p>This ConfigMap has no keys.</p>;
  return <ul className="resource-keys">
    {text.map(([key, value]) => <li key={'text:' + key}><strong>{key}</strong>{value ? <pre>{value}</pre> : <p>Empty value</p>}</li>)}
    {binary.map(([key, value]) => {
      const size = decodeBase64(value)?.length;
      return <li key={'binary:' + key}><strong>{key}</strong>
        <p>{size === undefined ? 'The value is not valid base64.' : `Binary data, ${size} bytes`}</p></li>;
    })}
  </ul>;
}
