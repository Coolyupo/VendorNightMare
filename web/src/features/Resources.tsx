import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { parse, stringify } from 'yaml';
import { api, cache, password, segment, session } from '../api/client';
import { collection, schema, type Resource } from '../api/discovery';
import { subscribe } from '../api/watch';
import { ConfirmDialog, Dialog, PromptDialog } from '../components/Dialog';
import { TableScroll } from '../components/TableScroll';
import { Can } from '../rbac/Can';
const Editor = lazy(() => import('./Editor')),
  Pod = lazy(() => import('./Pod').then(m => ({
    default: m.Pod
  })));
export function Resources({
  r,
  ns,
  work = false
}: {
  r: Resource;
  ns: string;
  work?: boolean;
}) {
  const path = collection(r, ns),
    key = ['list', path, work];
  const fetchList = () => api(path, 'GET', undefined, work ? {} : {
    Accept: 'application/json;as=Table;g=meta.k8s.io;v=v1,application/json'
  });
  const q = useQuery({
    queryKey: key,
    queryFn: fetchList
  });
  const [err, error] = useState(''),
    [editing, edit] = useState<{
      initial: string;
      name: string;
    } | null>(null),
    draft = useRef('');
  const [deleting, setDeleting] = useState<{ name: string; url: string } | null>(null);
  const [scaling, setScaling] = useState<{ name: string; url: string; initial: string } | null>(null);
  const [pod, setPod] = useState<any>();
  const [secretFor, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const version = q.data?.metadata?.resourceVersion ?? '';
  const ready = !!q.data;
  const latest = useRef({
    q,
    version
  });
  latest.current = {
    q,
    version
  };
  useEffect(() => {
    if (!ready || !r.verbs.includes('watch') || r.group === 'tenancy.api.akuma.io') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const res = await latest.current.q.refetch({
        throwOnError: true
      });
      return res.data?.metadata?.resourceVersion || '';
    };
    const end = subscribe({
      path,
      version: latest.current.version,
      relist: refresh,
      error,
      event(evt) {
        if (work) {
          cache.setQueryData(['list', path, true], (old: any) => {
            if (!old) return old;
            const items = old.items.filter((v: any) => v.metadata.name !== evt.object.metadata.name);
            if (evt.type !== 'DELETED') items.push(evt.object);
            return {
              ...old,
              items
            };
          });
        } else if (!timer) timer = setTimeout(() => {
          timer = undefined;
          void refresh().catch(e => error(String(e)));
        }, 1000);
      }
    });
    return () => {
      end();
      clearTimeout(timer);
    };
  }, [ready, path, r, work]);
  const capture = useCallback((text: string) => {
    draft.current = text;
  }, []);
  const openapi = useQuery({
    queryKey: ['schema', r.group, r.version],
    enabled: !!editing,
    queryFn: async () => (await schema(r)) ?? null,
    staleTime: 300000
  });
  const definition = Object.values(openapi.data?.components?.schemas || {}).find((obj: any) => obj['x-kubernetes-group-version-kind']?.some((gvk: any) => gvk.kind === r.kind && gvk.group === r.group && gvk.version === r.version));
  const access = (verb: string, name?: string, subresource?: string) => ({
    verb,
    resource: r.name,
    group: r.group,
    namespace: r.namespaced ? ns : undefined,
    name,
    subresource
  });
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    error('');
    try {
      await fn();
    } catch (e) {
      error(String(e));
    } finally {
      setBusy(false);
    }
  }
  const open = (name = '') => run(async () => {
    const obj = name ? await api(path + '/' + segment(name)) : {
      apiVersion: [r.group, r.version].filter(Boolean).join('/'),
      kind: r.kind,
      metadata: {
        name: '',
        ...(r.namespaced ? {
          namespace: ns
        } : {})
      },
      spec: {}
    };
    draft.current = stringify(obj);
    edit({
      initial: draft.current,
      name
    });
  });
  const rows = q.data?.rows || q.data?.items?.map((o: any) => ({
    object: o,
    cells: [o.metadata.name]
  })) || [];
  const cols = q.data?.columnDefinitions || [{
    name: 'Name'
  }];
  return <section><header><h2>{r.kind}</h2><Can access={access('create')}><button onClick={() => open()}>Create {r.kind}</button></Can></header>{(err || q.error) && <p role="alert">{err || String(q.error)}</p>}
 {q.isLoading ? 'Loading resources…' : <TableScroll label={r.kind + ' table'}><table><thead><tr>{cols.map((c: any) => <th key={c.name}>{c.name}</th>)}{work && <th>Status</th>}<th>Actions</th></tr></thead><tbody>{rows.map((row: any) => {
          const o = row.object || {},
            name = o.metadata?.name || row.cells[0],
            url = path + '/' + segment(name);
          return <tr key={name}>{row.cells.map((c: any, i: number) => <td key={i}>{String(c ?? '—')}</td>)}{work && <td>{r.name === 'pods' ? o.status?.phase : o.status?.observedGeneration >= o.metadata?.generation && (o.status?.updatedReplicas ?? 0) === o.spec?.replicas && (o.status?.availableReplicas ?? 0) === o.spec?.replicas ? 'Available' : 'Progressing'} {o.spec?.replicas}</td>}<td><Can access={access('get', name)}><button onClick={() => open(name)}>YAML</button></Can><Can access={access('delete', name)}><button onClick={() => setDeleting({ name, url })}>Delete</button></Can>
 {work && r.name === 'deployments' && <><Can access={access('patch', name, 'scale')}><button onClick={() => setScaling({ name, url, initial: String(o.spec?.replicas ?? 1) })}>Scale</button></Can><Can access={access('patch', name)}><button onClick={() => run(async () => {
                    await api(url, 'PATCH', {
                      spec: {
                        template: {
                          metadata: {
                            annotations: {
                              'kubectl.kubernetes.io/restartedAt': new Date().toISOString()
                            }
                          }
                        }
                      }
                    }, {
                      'Content-Type': 'application/merge-patch+json'
                    });
                    await q.refetch();
                  })}>Restart rollout</button></Can></>}
 {work && r.name === 'pods' && ['Logs', 'Terminal'].map(mode => <Can key={mode} access={access(mode === 'Logs' ? 'get' : 'create', name, mode === 'Logs' ? 'log' : 'exec')}><button onClick={() => setPod({
                  mode,
                  path: url,
                  pod: o
                })}>{mode}</button></Can>)}{r.name === 'users' && <Can access={access('update', name)}><button onClick={() => setSecret(name)}>Set password</button></Can>}</td></tr>;
        })}</tbody></table></TableScroll>}
 {deleting && <ConfirmDialog title={'Delete ' + deleting.name} requireText={deleting.name} confirmLabel="Delete" danger onClose={() => setDeleting(null)} onConfirm={async () => {
    await api(deleting.url, 'DELETE');
    await q.refetch();
  }}><p>Type <strong>{deleting.name}</strong> to delete this resource.</p></ConfirmDialog>}
 {scaling && <PromptDialog title={'Scale ' + scaling.name} label="Replica count" initial={scaling.initial} confirmLabel="Scale"
    validate={value => /^\d+$/.test(value) ? undefined : 'Enter a nonnegative integer.'} onClose={() => setScaling(null)} onConfirm={async value => {
      await api(scaling.url + '/scale', 'PATCH', { spec: { replicas: Number(value) } }, { 'Content-Type': 'application/merge-patch+json' });
      await q.refetch();
    }} />}
 {editing && <Dialog title={editing.name || 'New ' + r.kind} onClose={() => edit(null)} dismissible={false}><Suspense fallback="Loading editor…"><Editor initial={editing.initial} change={capture} /></Suspense>{!!definition && <details><summary>Resource schema</summary><pre>{stringify(definition)}</pre></details>}<p role="alert">{err}</p><div className="dialog-actions"><button className="text" disabled={busy} onClick={() => edit(null)}>Close</button><Can access={access(editing.name ? 'update' : 'create', editing.name || undefined)}><button className="filled" disabled={busy} onClick={() => run(async () => {
          const o = parse(draft.current);
          await api(path + (editing.name ? '/' + segment(editing.name) : ''), editing.name ? 'PUT' : 'POST', o);
          edit(null);
          await q.refetch();
          if (!editing.name && r.name === 'users') setSecret(o.metadata.name);
        })}>Save</button></Can></div></Dialog>}
 {secretFor && <Dialog title={'Set password for ' + secretFor} onClose={() => setSecret('')} dismissible={!busy}><p>The account exists. Save its password below.</p><form onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void run(async () => {
          await password(secretFor, String(data.get('password')), String(data.get('current') || '') || undefined);
          setSecret('');
        });
      }}>{session?.user.username === secretFor && <input name="current" type="password" aria-label="Current password" placeholder="Current password" required />}<input name="password" type="password" aria-label="New password" placeholder="New password" required /><p role="alert">{err}</p><div className="dialog-actions"><button className="text" type="button" disabled={busy} onClick={() => setSecret('')}>Close</button><button className="filled" disabled={busy}>Save password</button></div></form></Dialog>}
 {pod && <Suspense fallback="Opening…"><Pod {...pod} close={() => setPod(null)} /></Suspense>}</section>;
}
