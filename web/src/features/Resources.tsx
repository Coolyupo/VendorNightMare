import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, password, segment, session } from '../api/client';
import { collection, type Resource } from '../api/discovery';
import { subscribe } from '../api/watch';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { TableScroll } from '../components/TableScroll';
import { Can } from '../rbac/Can';
import { ResourceEditor } from './ResourceEditor';

export function Resources({ r, ns }: { r: Resource; ns: string }) {
  const path = collection(r, ns);
  const q = useQuery({
    queryKey: ['list', path, false],
    queryFn: () => api(path, 'GET', undefined, { Accept: 'application/json;as=Table;g=meta.k8s.io;v=v1,application/json' })
  });
  const [err, error] = useState('');
  const [editing, edit] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [secretFor, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const version = q.data?.metadata?.resourceVersion ?? '';
  const { refetch } = q;
  useEffect(() => {
    if (!version || !r.verbs.includes('watch') || r.group === 'tenancy.api.akuma.io') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => (await refetch({ throwOnError: true })).data?.metadata?.resourceVersion ?? '';
    const stop = subscribe({
      path, version, relist: refresh, error,
      event() {
        timer ??= setTimeout(() => {
          timer = undefined;
          void refresh().catch(err => error(String(err)));
        }, 1000);
      }
    });
    return () => { stop(); clearTimeout(timer); };
  }, [version, path, r, refetch]);
  const access = (verb: string, name?: string) => ({
    verb, resource: r.name, group: r.group, namespace: r.namespaced ? ns : undefined, name
  });
  const supportsCreate = r.verbs.includes('create');
  const supportsGet = r.verbs.includes('get');
  const supportsUpdate = r.verbs.includes('update');
  const supportsDelete = r.verbs.includes('delete');
  const rows = q.data?.rows || q.data?.items?.map((o: any) => ({ object: o, cells: [o.metadata.name] })) || [];
  const cols = q.data?.columnDefinitions || [{ name: 'Name' }];
  return <section>
    <header><h2>{r.kind}</h2>{supportsCreate && <Can access={access('create')}><button onClick={() => edit('')}>Create {r.kind}</button></Can>}</header>
    {(err || q.error) && <p role="alert">{err || String(q.error)}</p>}
    {q.isLoading ? 'Loading resources…' : <TableScroll label={r.kind + ' table'}><table>
      <thead><tr>{cols.map((c: any) => <th key={c.name}>{c.name}</th>)}<th>Actions</th></tr></thead>
      <tbody>{rows.map((row: any) => {
        const name = row.object?.metadata?.name || row.cells[0];
        return <tr key={name}>
          {row.cells.map((c: any, i: number) => <td key={i}>{String(c ?? '—')}</td>)}
          <td>{supportsGet && <Can access={access('get', name)}><button onClick={() => edit(name)}>YAML</button></Can>}
            {supportsDelete && <Can access={access('delete', name)}><button onClick={() => setDeleting(name)}>Delete</button></Can>}
            {r.name === 'users' && supportsUpdate && <Can access={access('update', name)}><button onClick={() => setSecret(name)}>Set password</button></Can>}
          </td>
        </tr>;
      })}</tbody>
    </table></TableScroll>}
    {deleting && <ConfirmDialog title={'Delete ' + deleting} requireText={deleting} confirmLabel="Delete" danger onClose={() => setDeleting(null)} onConfirm={async () => {
      await api(path + '/' + segment(deleting), 'DELETE');
      await q.refetch();
    }}><p>Type <strong>{deleting}</strong> to delete this resource.</p></ConfirmDialog>}
    {editing !== null && <ResourceEditor resource={r} namespace={ns} name={editing || undefined}
      saveAllowed={editing ? (supportsUpdate ? undefined : false) : (supportsCreate ? undefined : false)}
      onClose={() => edit(null)} onSaved={name => {
      edit(null);
      void refetch();
      if (!editing && r.name === 'users') setSecret(name);
    }} />}
    {secretFor && <Dialog title={'Set password for ' + secretFor} onClose={() => setSecret('')} dismissible={!busy}>
      <p>The account exists. Save its password below.</p>
      <form onSubmit={async e => {
        e.preventDefault();
        if (busy) return;
        const data = new FormData(e.currentTarget);
        setBusy(true);
        error('');
        try {
          await password(secretFor, String(data.get('password')), String(data.get('current') || '') || undefined);
          setSecret('');
        } catch (err) { error(String(err)); }
        finally { setBusy(false); }
      }}>
        {session?.user.username === secretFor && <input name="current" type="password" aria-label="Current password" placeholder="Current password" required />}
        <input name="password" type="password" aria-label="New password" placeholder="New password" required />
        {err && <p role="alert">{err}</p>}
        <div className="dialog-actions"><button className="text" type="button" disabled={busy} onClick={() => setSecret('')}>Close</button><button className="filled" disabled={busy}>Save password</button></div>
      </form>
    </Dialog>}
  </section>;
}
