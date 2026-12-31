import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { ConfirmDialog } from '../../components/Dialog';
import { TableScroll } from '../../components/TableScroll';
import { Can } from '../../rbac/Can';
import { ReleaseDialog } from './ReleaseDialog';
import { charts, group, releasePath, templatesPath, type Release, type Template } from './resources';
/** Mount with `key={ns}` so that dialogs never outlive a project switch. */
export function Catalog({
  ns
}: {
  ns: string;
}) {
  const templates = useQuery({
    queryKey: ['catalog', 'templates'],
    queryFn: async (): Promise<Template[]> => (await api(templatesPath)).items,
    refetchInterval: 60000
  });
  const releases = useQuery({
    queryKey: ['catalog', 'releases', ns],
    enabled: !!ns,
    queryFn: async (): Promise<Release[]> => (await api(releasePath(ns))).items,
    // Reconciliation is asynchronous: follow it closely while something is in progress.
    refetchInterval: q => q.state.data?.some(r => state(r) !== 'Ready' && state(r) !== 'Failed') ? 3000 : 15000
  });
  const [dialog, open] = useState<{
      versions: Template[];
      initial?: Template;
      release?: Release;
    } | null>(null),
    [deleting, setDeleting] = useState<string | null>(null);
  const available = charts(templates.data || []);
  const access = (verb: string, name?: string) => ({
    verb,
    group,
    resource: 'catalogreleases',
    namespace: ns,
    name
  });
  function upgrade(release: Release) {
    const current = templates.data?.find(t => t.metadata.name === release.spec.templateRef.name);
    // The template may be gone from its repository; offer everything rather than nothing.
    const versions = available.find(c => current && c.versions.includes(current))?.versions || templates.data || [];
    open({
      versions,
      initial: current,
      release
    });
  }
  return <><section aria-label="Releases"><h2>Releases</h2>{!ns ? <p>No project selected. Create or join a project to install charts.</p> : releases.error ? <p role="alert">{releases.error.message}</p> : releases.isLoading ? 'Loading releases…' : !releases.data?.length ? <p>No releases in {ns}.</p> : <TableScroll label="Release table"><table><thead><tr>{['Name', 'Chart', 'Status', 'Details', 'Actions'].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{releases.data.map(r => {
          const name = r.metadata.name,
            t = templates.data?.find(t => t.metadata.name === r.spec.templateRef.name);
          return <tr key={name}><td>{name}</td><td>{t ? `${t.spec.displayName} ${t.spec.version}` : r.spec.templateRef.name}</td><td>{state(r)}</td><td>{r.status?.conditions?.map(c => <div key={c.type}>{c.type}={c.status} · {c.reason}{c.message && ': ' + c.message}</div>)}</td><td>{!r.metadata.deletionTimestamp && <><Can access={access('patch', name)}><button disabled={!templates.data?.length} onClick={() => upgrade(r)}>Upgrade</button></Can><Can access={access('delete', name)}><button onClick={() => setDeleting(name)}>Delete</button></Can></>}</td></tr>;
        })}</tbody></table></TableScroll>}</section>
 <section aria-label="Charts"><h2>Charts</h2>{templates.error ? <p role="alert">{templates.error.message}</p> : templates.isLoading ? 'Loading charts…' : !available.length ? <p>No charts available. A platform administrator can add a CatalogSource.</p> : <TableScroll label="Chart table"><table><thead><tr>{['Chart', 'Latest version', 'Source', 'Description', 'Actions'].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{available.map(({
          key,
          versions
        }) => {
          const latest = versions[0];
          return <tr key={key}><td>{latest.spec.displayName}</td><td>{latest.spec.version}</td><td>{latest.spec.sourceName}</td><td>{latest.spec.description}</td><td>{ns && <Can access={access('create')}><button aria-label={'Install ' + latest.spec.displayName} onClick={() => open({
                versions,
                initial: latest
              })}>Install</button></Can>}</td></tr>;
        })}</tbody></table></TableScroll>}</section>
 {deleting && <ConfirmDialog title={'Delete ' + deleting} requireText={deleting} confirmLabel="Delete" danger onClose={() => setDeleting(null)} onConfirm={async () => {
    await api(releasePath(ns, deleting), 'DELETE');
    await releases.refetch();
  }}><p>Type <strong>{deleting}</strong> to delete this release.</p></ConfirmDialog>}
 {dialog && <ReleaseDialog key={dialog.release?.metadata.name || dialog.initial?.metadata.name} ns={ns} {...dialog} close={() => open(null)} done={releases.refetch} />}</>;
}
/** A stale phase must not look current: the controller reports the generation it acted on. */
function state(r: Release) {
  if (r.metadata.deletionTimestamp) return 'Deleting';
  if (r.spec.paused) return 'Paused';
  const seen = r.status?.conditions?.find(c => c.type === 'Ready')?.observedGeneration;
  return seen !== undefined && seen === r.metadata.generation ? r.status?.phase || 'Pending' : 'Pending';
}
