import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import { api, segment } from '../../api/client';
import { collection, type Resource } from '../../api/discovery';
import { ConfirmDialog, Dialog, PromptDialog } from '../../components/Dialog';
import { useWorkloadAccess, type Access } from '../../rbac/Can';
import { ResourceEditor } from '../ResourceEditor';
import { desiredReplicas, type Deployment, type Hpa, type WorkloadObject, type WorkloadScope } from './data';

const Pod = lazy(() => import('../Pod').then(m => ({ default: m.Pod })));
const patchHeaders = { 'Content-Type': 'application/merge-patch+json' };

function access(resource: Resource, verb: string, namespace?: string, name?: string, subresource?: string): Access {
  return { group: resource.group, resource: resource.name, verb, namespace: resource.namespaced ? namespace : undefined, name, subresource };
}

export function ResourceActions({ resource, item, scope, refresh, scale, pod }: {
  resource: Resource;
  item: WorkloadObject;
  scope: WorkloadScope;
  refresh: () => Promise<unknown>;
  scale?: { deployment: Deployment; hpas: Hpa[]; known: boolean };
  pod?: boolean;
}) {
  const { name, namespace = '' } = item.metadata;
  const secret = !resource.group && resource.name === 'secrets';
  const cluster = scope.kind === 'cluster';
  const input = (verb: string, subresource?: string) => access(resource, verb, namespace, name, subresource);
  const read = useWorkloadAccess(input('get'), cluster);
  const edit = useWorkloadAccess(input('update'), cluster);
  const remove = useWorkloadAccess(input('delete'), cluster);
  const scaleAllowed = useWorkloadAccess(input('patch', 'scale'), cluster, !!scale);
  const restart = useWorkloadAccess(input('patch'), cluster, !!scale);
  const logs = useWorkloadAccess(input('get', 'log'), cluster, !!pod);
  const terminal = useWorkloadAccess(input('create', 'exec'), cluster, !!pod);
  const [dialog, setDialog] = useState<'yaml' | 'yaml-warning' | 'delete' | 'warning' | 'scale' | 'Logs' | 'Terminal' | null>(null);
  const [scaleInitial, setScaleInitial] = useState('');
  const [error, setError] = useState('');
  const [restarting, setRestarting] = useState(false);
  const scaleButton = useRef<HTMLButtonElement>(null);
  const path = collection(resource, namespace) + '/' + segment(name);
  const close = () => setDialog(null);
  const closeScale = () => { setDialog(null); requestAnimationFrame(() => scaleButton.current?.focus()); };
  return <div className="workload-actions">
    {read && <button onClick={() => setDialog(secret ? 'yaml-warning' : 'yaml')}>YAML</button>}
    {remove && <button onClick={() => setDialog('delete')}>Delete</button>}
    {scale && scaleAllowed && <button ref={scaleButton} onClick={() => {
      setScaleInitial(String(desiredReplicas(scale.deployment)));
      setDialog(scale.hpas.length || !scale.known ? 'warning' : 'scale');
    }}>Scale</button>}
    {restart && <button disabled={restarting} onClick={async () => {
      setError('');
      setRestarting(true);
      try {
        await api(path, 'PATCH', { spec: { template: { metadata: {
          annotations: { 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() }
        } } } }, patchHeaders);
        await refresh();
      } catch (err) { setError(String(err)); }
      finally { setRestarting(false); }
    }}>Restart rollout</button>}
    {logs && <button onClick={() => setDialog('Logs')}>Logs</button>}
    {terminal && <button onClick={() => setDialog('Terminal')}>Terminal</button>}
    {error && <p role="alert">{error}</p>}
    {dialog === 'yaml-warning' && <Dialog title={'Show YAML for ' + name} onClose={close}
      actions={<><button onClick={close}>Cancel</button><button className="filled" onClick={() => setDialog('yaml')}>Show YAML</button></>}>
      <p>The YAML shows every value in this Secret. Anyone who can see your screen can read them.</p>
    </Dialog>}
    {dialog === 'yaml' && (!secret || read) && <ResourceEditor resource={resource} namespace={namespace} name={name} saveAllowed={edit} lockIdentity
      onClose={close} onSaved={() => { close(); void refresh(); }} />}
    {dialog === 'delete' && <ConfirmDialog title={'Delete ' + name} requireText={name} confirmLabel="Delete" danger onClose={close}
      onConfirm={async () => { await api(path, 'DELETE'); await refresh(); }}>
      <p>Type <strong>{name}</strong> to delete this resource{namespace && ' in ' + namespace}.</p>
    </ConfirmDialog>}
    {dialog === 'warning' && <Dialog title={'Autoscaling for ' + name} onClose={closeScale}
      actions={<><button onClick={closeScale}>Cancel</button><button className="filled" onClick={() => setDialog('scale')}>Continue</button></>}>
      {scale?.hpas.length ? <p>{scale.hpas.map(h => `${h.metadata.name} (${h.spec?.minReplicas ?? 1}–${h.spec?.maxReplicas ?? '—'})`).join(', ')} manages this deployment. The HPA may overwrite the replica count.</p>
        : <p>Autoscaling information is unavailable. An HPA may overwrite the replica count.</p>}
    </Dialog>}
    {dialog === 'scale' && <PromptDialog title={'Scale ' + name} label="Replica count" initial={scaleInitial} confirmLabel="Scale"
      validate={value => /^\d+$/.test(value) && Number(value) <= 2147483647 ? undefined : 'Enter a nonnegative replica count up to 2147483647.'}
      onClose={closeScale} onConfirm={async value => {
        await api(path + '/scale', 'PATCH', { spec: { replicas: Number(value) } }, patchHeaders);
        await refresh();
      }} />}
    {(dialog === 'Logs' || dialog === 'Terminal') && <Suspense fallback="Opening…"><Pod path={path} mode={dialog} pod={item} close={close} /></Suspense>}
  </div>;
}

export function CreateResource({ resource, scope, namespaces, refresh }: {
  resource: Resource; scope: WorkloadScope; namespaces: string[]; refresh: () => Promise<unknown>;
}) {
  const cluster = scope.kind === 'cluster' && resource.namespaced;
  const allowed = useWorkloadAccess(access(resource, 'create', scope.namespace), cluster && !scope.namespace);
  const [dialog, setDialog] = useState<'namespace' | 'yaml' | null>(null);
  const [namespace, setNamespace] = useState('');
  const selectedAllowed = useWorkloadAccess(access(resource, 'create', namespace), false, !!dialog && (!resource.namespaced || !!namespace));
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setDialog(null); requestAnimationFrame(() => trigger.current?.focus()); };
  return <>
    {allowed && <button ref={trigger} onClick={() => {
      setNamespace(scope.namespace ?? '');
      setDialog(cluster ? 'namespace' : 'yaml');
    }}>Create {resource.kind}</button>}
    {dialog === 'namespace' && <Dialog title={'Choose namespace for ' + resource.kind} onClose={close}
      actions={<><button onClick={close}>Cancel</button><button className="filled" disabled={!namespace || !selectedAllowed} onClick={() => setDialog('yaml')}>Continue</button></>}>
      <label className="dialog-field">Target namespace<select value={namespace} onChange={e => setNamespace(e.target.value)}>
        <option value="">Select namespace</option>{namespaces.map(name => <option key={name}>{name}</option>)}
      </select></label>
      {namespace && !selectedAllowed && <p>Create permission has not been confirmed for {namespace}.</p>}
    </Dialog>}
    {dialog === 'yaml' && <ResourceEditor resource={resource} namespace={namespace} saveAllowed={selectedAllowed} lockIdentity onClose={close}
      onSaved={() => { close(); void refresh(); }} />}
  </>;
}

export function Details({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <Dialog title={title} onClose={close} actions={<button onClick={close}>Close</button>}>{children}</Dialog>;
}
