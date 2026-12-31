import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { describeValue, objectKey, secrets, type WorkloadTabProps } from './data';
import { CreateResource, Details, ResourceActions } from './ResourceActions';
import { describeSecretError, readSecret, useSecretList } from './secretList';
import { accessKey, useAccessReview, useWorkloadView, WorkloadTable } from './Workloads';

export function SecretsTab({ scope, namespaces }: WorkloadTabProps) {
  const { namespaceState } = useWorkloadView();
  const cluster = scope.kind === 'cluster';
  const allNamespaces = cluster && !scope.namespace;
  const list = useSecretList(scope.namespace ? [scope.namespace] : namespaces, !allNamespaces || namespaceState !== 'loading');
  const [selected, setSelected] = useState<{ namespace: string; name: string }>();
  const client = useQueryClient();
  const denied = list.denied.join(', ');
  useEffect(() => {
    if (denied) void client.invalidateQueries({ queryKey: accessKey });
  }, [denied, client]);
  const present = selected && list.rows.some(row => objectKey(row) === selected.namespace + '/' + selected.name);
  return <section aria-label="Secrets">
    <header><h2>Secrets</h2><CreateResource resource={secrets} {...{ scope, namespaces }} refresh={list.refetch} /></header>
    {allNamespaces && namespaceState === 'partial' && <p role="status">Namespaces could not be listed. Only Secrets in known namespaces are shown.</p>}
    {denied && <p role="alert">{cluster ? 'Results are incomplete. ' : ''}Access denied in {denied}.</p>}
    {list.failed.map(({ namespace, message }) => <p role="alert" key={namespace}>Could not refresh secrets in {namespace}. {message}</p>)}
    {list.pending && list.rows.length > 0 && <p role="status">Loading more namespaces…</p>}
    <WorkloadTable label="Secrets" list={{ isLoading: list.pending && !list.rows.length, error: null }} headers={[
      'Name', ...(cluster ? ['Namespace'] : []), 'Type', 'Keys', 'Age', 'Actions'
    ]}>
      {list.rows.map(row => {
        const { name, namespace = '' } = row.metadata;
        return <tr key={objectKey(row)}>
          <th scope="row"><button className="text" onClick={() => setSelected({ namespace, name })}>{name}</button></th>
          {cluster && <td>{namespace}</td>}
          <td className="workload-metrics">{row.type || '—'}</td><td>{row.keys}</td><td>{row.age || '—'}</td>
          <td><ResourceActions resource={secrets} item={row} scope={scope} refresh={list.refetch} /></td>
        </tr>;
      })}
    </WorkloadTable>
    {selected && <Details title={'Secret · ' + selected.name} close={() => setSelected(undefined)}>
      {present ? <SecretDetails key={selected.namespace + '/' + selected.name} {...selected} /> : <p>This Secret is no longer in the list.</p>}
    </Details>}
  </section>;
}

function SecretDetails({ namespace, name }: { namespace: string; name: string }) {
  const review = useAccessReview({ group: '', resource: 'secrets', verb: 'get', namespace, name });
  if (review.allowed) return <SecretValues namespace={namespace} name={name} />;
  return review.denied ? <p>Access denied</p>
    : review.error ? <p role="alert">Permissions could not be checked. Retrying…</p>
      : <p role="status">Checking permissions…</p>;
}

/** Values live only in this component's state, so closing or losing access discards them. */
function SecretValues({ namespace, name }: { namespace: string; name: string }) {
  const [result, setResult] = useState<{ data?: Record<string, string>; error?: string }>({});
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const controller = new AbortController();
    readSecret(namespace, name, controller.signal).then(
      secret => { if (!controller.signal.aborted) setResult({ data: secret.data ?? {} }); },
      error => { if (!controller.signal.aborted) setResult({ error: describeSecretError(error) }); }
    );
    return () => controller.abort();
  }, [namespace, name]);
  if (result.error) return <p role="alert">{result.error}</p>;
  if (!result.data) return <p role="status">Loading Secret…</p>;
  const keys = Object.keys(result.data).sort();
  if (!keys.length) return <p>This Secret has no keys.</p>;
  return <ul className="resource-keys">{keys.map(key => {
    const visible = shown.has(key);
    return <li key={key}>
      <div><strong>{key}</strong><button aria-label={(visible ? 'Hide ' : 'Show ') + key} onClick={() => setShown(old => {
        const next = new Set(old);
        if (!next.delete(key)) next.add(key);
        return next;
      })}>{visible ? 'Hide' : 'Show'}</button></div>
      {visible ? <SecretValue value={result.data![key]} /> : <p>Value hidden</p>}
    </li>;
  })}</ul>;
}

function SecretValue({ value }: { value: string }) {
  const decoded = describeValue(value);
  if (decoded.kind === 'text') return decoded.text ? <pre>{decoded.text}</pre> : <p>Empty value</p>;
  return <p>{decoded.kind === 'binary' ? `Binary data, ${decoded.size} bytes` : 'The value is not valid base64.'}</p>;
}
