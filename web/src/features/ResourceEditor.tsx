import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { parse, stringify, YAMLParseError } from 'yaml';
import { api, segment } from '../api/client';
import { collection, schema, type Resource } from '../api/discovery';
import { Dialog } from '../components/Dialog';
import { Can } from '../rbac/Can';
import { describeSecretError, readSecret } from './workloads/secretList';

const Editor = lazy(() => import('./Editor'));

export function ResourceEditor({ resource, namespace, name, onClose, onSaved, saveAllowed, lockIdentity = false }: {
  resource: Resource;
  namespace: string;
  name?: string;
  onClose: () => void;
  onSaved: (name: string) => void;
  saveAllowed?: boolean;
  lockIdentity?: boolean;
}) {
  const path = collection(resource, namespace) + (name ? '/' + segment(name) : '');
  const secret = !resource.group && resource.name === 'secrets';
  const draft = useRef<string | null>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const capture = useCallback((text: string) => { draft.current = text; }, []);
  const object = useQuery({
    queryKey: ['resource-editor', path],
    enabled: !!name,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => (secret ? readSecret(namespace, name!, signal) : api(path, 'GET', undefined, {}, signal)).then(stringifyObject)
  });
  // Freeze the initial text for this editor instance even if another query changes the cache.
  const [initialObject, setInitialObject] = useState<string>();
  if (name && object.data !== undefined && initialObject === undefined) setInitialObject(object.data);
  const endpointSlice = resource.group === 'discovery.k8s.io' && resource.name === 'endpointslices';
  const initial = name ? initialObject : stringifyObject({
    apiVersion: [resource.group, resource.version].filter(Boolean).join('/'),
    kind: resource.kind,
    metadata: { name: '', ...(resource.namespaced ? { namespace } : {}) },
    ...(secret
      ? { type: 'Opaque', data: {} }
      : !resource.group && resource.name === 'configmaps'
        ? { data: {} }
        : endpointSlice
          ? { addressType: 'IPv4', endpoints: [], ports: [] }
          : { spec: {} })
  });
  const openapi = useQuery({
    queryKey: ['schema', resource.group, resource.version],
    queryFn: async () => (await schema(resource)) ?? null,
    staleTime: 300_000
  });
  const definition = Object.values(openapi.data?.components?.schemas ?? {}).find((o: any) =>
    o['x-kubernetes-group-version-kind']?.some((v: any) =>
      v.kind === resource.kind && v.group === resource.group && v.version === resource.version));
  async function save() {
    if (pending.current || initial === undefined) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const body = secret ? parseSecret(draft.current ?? initial) : parse(draft.current ?? initial);
      if (lockIdentity) {
        if (!body || typeof body !== 'object' || !body.metadata || typeof body.metadata.name !== 'string') {
          throw new Error('Enter a resource name in metadata.name.');
        }
        segment(body.metadata.name);
        if (name && name !== body.metadata.name) throw new Error('The resource name must match the selected resource.');
        if (resource.namespaced && body.metadata.namespace !== namespace) throw new Error('The namespace must match the selected namespace.');
      }
      try { await api(path, name ? 'PUT' : 'POST', body); }
      catch (err) { throw secret ? new Error(describeSecretError(err)) : err; }
      onSaved(body.metadata?.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const saveButton = <button className="filled" disabled={busy || initial === undefined} onClick={() => void save()}>Save</button>;
  return <Dialog title={name || 'New ' + resource.kind} onClose={onClose} dismissible={false}
    actions={<><button className="text" disabled={busy} onClick={onClose}>Close</button>
      {saveAllowed === undefined
        ? <Can access={{ verb: name ? 'update' : 'create', group: resource.group, resource: resource.name, namespace: resource.namespaced ? namespace : undefined, name }}>{saveButton}</Can>
        : saveAllowed && saveButton}</>}>
    {initial !== undefined ? <Suspense fallback="Loading editor…"><Editor initial={initial} change={capture} /></Suspense>
      : !object.error && <p>Loading resource…</p>}
    {!!definition && <details><summary>Resource schema</summary><pre>{stringifyObject(definition)}</pre></details>}
    {(error || object.error) && <p role="alert">{error || (secret ? describeSecretError(object.error) : object.error?.message)}</p>}
  </Dialog>;
}
/** Parser errors and console warnings quote the source, which must not happen for a Secret. */
function parseSecret(text: string) {
  try { return parse(text, { logLevel: 'error' }); }
  catch (err) {
    const line = err instanceof YAMLParseError ? err.linePos?.[0].line : undefined;
    throw new Error(`The YAML is not valid${line ? ' at line ' + line : ''}.`);
  }
}
function stringifyObject(value: unknown) { return stringify(value); }
