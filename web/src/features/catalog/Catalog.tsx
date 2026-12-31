import { useCallback, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { ConfirmDialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { TableScroll } from '../../components/TableScroll';
import { Can, useWorkloadAccess } from '../../rbac/Can';
import { CatalogBrowse } from './CatalogBrowse';
import { AddCatalogSource, CatalogSources, useCatalogSourcePermissions, useCatalogSources } from './CatalogSources';
import { ChartDetail } from './ChartDetail';
import { ReleaseDialog } from './ReleaseDialog';
import {
  catalogSourcesPath,
  charts,
  describeSourceStatus,
  group,
  parseCatalogPath,
  releasePath,
  templatesPath,
  type CatalogSource,
  type Release,
  type Template,
} from './resources';
import './catalog.css';

/** Mount with `key={ns}` so that dialogs never outlive a project switch. */
export function Catalog({
  ns,
  pathname = '/catalog',
}: {
  ns: string;
  pathname?: string;
}) {
  const parsed = useMemo(() => parseCatalogPath(pathname), [pathname]);
  const sourcePerms = useCatalogSourcePermissions();

  const templates = useQuery({
    queryKey: ['catalog', 'templates'],
    queryFn: async (): Promise<Template[]> => (await api(templatesPath)).items ?? [],
    refetchInterval: 60_000,
  });

  const releases = useQuery({
    queryKey: ['catalog', 'releases', ns],
    enabled: !!ns && parsed.kind === 'browse',
    queryFn: async (): Promise<Release[]> => (await api(releasePath(ns))).items ?? [],
    // Reconciliation is asynchronous: follow it closely while something is in progress.
    refetchInterval: (q) =>
      q.state.data?.some((r) => state(r) !== 'Ready' && state(r) !== 'Failed') ? 3_000 : 15_000,
  });

  const [dialog, open] = useState<{
    versions: Template[];
    initial?: Template;
    release?: Release;
  } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const available = useMemo(() => charts(templates.data || []), [templates.data]);
  const canInstall = useWorkloadAccess(
    { verb: 'create', group, resource: 'catalogreleases', namespace: ns },
    false,
    Boolean(ns),
  );

  const refetchTemplates = templates.refetch;
  const handleTemplatesChanged = useCallback(() => refetchTemplates(), [refetchTemplates]);
  const sources = useCatalogSources(
    sourcePerms,
    parsed.kind === 'browse' || parsed.kind === 'sources',
    handleTemplatesChanged,
  );

  const access = (verb: string, name?: string) => ({
    verb,
    group,
    resource: 'catalogreleases',
    namespace: ns,
    name,
  });

  function upgrade(release: Release) {
    const current = templates.data?.find((t) => t.metadata.name === release.spec.templateRef.name);
    const chartGroup = current
      ? available.find((c) => c.versions.includes(current))
      : undefined;
    if (!current || !chartGroup) return;
    open({
      versions: chartGroup.versions,
      initial: current,
      release,
    });
  }

  return (
    <div className="catalog">
      {sourcePerms.canList && (
        <div className="catalog-toolbar">
          <nav className="workload-tabs" aria-label="Catalog sections">
            <Link
              to="/catalog"
              activeOptions={{ exact: true }}
              aria-current={parsed.kind === 'browse' ? 'page' : undefined}
            >
              Charts
            </Link>
            <Link
              to={catalogSourcesPath}
              activeOptions={{ exact: true }}
              aria-current={parsed.kind === 'sources' ? 'page' : undefined}
            >
              Sources
            </Link>
          </nav>
          {parsed.kind === 'browse' && (
            <AddCatalogSource permissions={sourcePerms} onTemplatesChanged={handleTemplatesChanged} />
          )}
        </div>
      )}

      {parsed.kind === 'invalid' && (
        <section>
          <p className="catalog-back">
            <Link to="/catalog">← Back to Catalog</Link>
          </p>
          <p>Invalid Catalog address.</p>
        </section>
      )}

      {parsed.kind === 'sources' && (
        <CatalogSources
          permissions={sourcePerms}
          sourcesQuery={sources}
          onTemplatesChanged={handleTemplatesChanged}
        />
      )}

      {parsed.kind === 'detail' && (
        <ChartDetail
          sourceName={parsed.sourceName}
          chart={parsed.chart}
          templates={templates.data ?? []}
          templatesLoading={templates.isLoading}
          templatesError={templates.error}
          canInstall={canInstall}
          onInstall={(versions, selected) => open({ versions, initial: selected })}
        />
      )}

      {parsed.kind === 'browse' && (
        <>
          <div className="catalog-summary">
            <article>
              <span className="catalog-summary-icon"><Icon name="catalog" /></span>
              <div>
                <h2>Installed releases</h2>
                <p>{ns ? <>In project <span className="mono">{ns}</span></> : 'No project'}</p>
              </div>
              <span className="chip mono">
                {releases.error ? 'Unavailable' : `${releases.data?.length ?? '—'} installed`}
              </span>
            </article>
            {sourcePerms.canList && <SourceSummary sources={sources.data} failed={sources.isError} />}
          </div>

          <section aria-label="Releases">
            <h2>Releases</h2>
            {!ns ? (
              <p>No project selected. Create or join a project to install charts.</p>
            ) : releases.error ? (
              <p role="alert">{releases.error.message}</p>
            ) : releases.isLoading ? (
              'Loading releases…'
            ) : !releases.data?.length ? (
              <p>No releases in {ns}.</p>
            ) : (
              <TableScroll label="Release table">
                <table>
                  <thead>
                    <tr>
                      {['Name', 'Chart', 'Status', 'Details', 'Actions'].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {releases.data.map((r) => {
                      const name = r.metadata.name;
                      const t = templates.data?.find(
                        (tpl) => tpl.metadata.name === r.spec.templateRef.name,
                      );
                      const upgradeAvailable = Boolean(
                        t && available.some((c) => c.versions.includes(t)),
                      );
                      return (
                        <tr key={name}>
                          <td>{name}</td>
                          <td>
                            {t
                              ? `${t.spec.displayName} ${t.spec.version}`
                              : r.spec.templateRef.name}
                          </td>
                          <td>{state(r)}</td>
                          <td>
                            {r.status?.conditions?.map((c) => (
                              <div key={c.type}>
                                {c.type}={c.status} · {c.reason}
                                {c.message && ': ' + c.message}
                              </div>
                            ))}
                          </td>
                          <td>
                            {!r.metadata.deletionTimestamp && (
                              <div className="catalog-row-actions">
                                {upgradeAvailable ? (
                                  <Can access={access('patch', name)}>
                                    <button onClick={() => upgrade(r)}>Upgrade</button>
                                  </Can>
                                ) : (
                                  <span className="catalog-unavailable">
                                    Source unavailable
                                  </span>
                                )}
                                <Can access={access('delete', name)}>
                                  <button onClick={() => setDeleting(name)}>Delete</button>
                                </Can>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </section>

          <CatalogBrowse
            available={available}
            isLoading={templates.isLoading}
            error={templates.error}
            canInstall={canInstall}
            onInstall={(group) => open({ versions: group.versions, initial: group.versions[0] })}
          />
        </>
      )}

      {deleting && (
        <ConfirmDialog
          title={'Delete ' + deleting}
          requireText={deleting}
          confirmLabel="Delete"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await api(releasePath(ns, deleting), 'DELETE');
            await releases.refetch();
          }}
        >
          <p>
            Type <strong>{deleting}</strong> to delete this release.
          </p>
        </ConfirmDialog>
      )}

      {dialog && (
        <ReleaseDialog
          key={dialog.release?.metadata.name || dialog.initial?.metadata.name}
          ns={ns}
          {...dialog}
          close={() => open(null)}
          done={async () => {
            if (ns) await releases.refetch();
          }}
        />
      )}
    </div>
  );
}

function SourceSummary({ sources, failed }: { sources?: CatalogSource[]; failed: boolean }) {
  const phases = (sources ?? []).map((source) => describeSourceStatus(source).phase);
  const errors = phases.filter((phase) => phase === 'Failed').length;
  const ready = phases.filter((phase) => phase === 'Ready').length;
  const only = sources?.length === 1 ? sources[0] : undefined;
  const [tone, label] = failed ? ['unknown', 'Unavailable']
    : !sources ? ['neutral', 'Loading…']
    : errors ? ['down', `${errors} failed`]
    : ready < phases.length ? ['degraded', `${phases.length - ready} syncing`]
    : ready ? ['healthy', 'Synced'] : ['neutral', 'None'];
  return (
    <article>
      <span className="catalog-summary-icon"><Icon name="sync" /></span>
      <div>
        <h2>{only ? only.spec.displayName : 'Chart sources'}</h2>
        <p className={only && 'mono'}>
          {only ? only.spec.url : sources ? `${ready} of ${sources.length} sources ready` : '—'}
        </p>
      </div>
      <span className={`status-badge status-${tone}`}>{label}</span>
    </article>
  );
}

/** A stale phase must not look current: the controller reports the generation it acted on. */
function state(r: Release) {
  if (r.metadata.deletionTimestamp) return 'Deleting';
  if (r.spec.paused) return 'Paused';
  const seen = r.status?.conditions?.find((c) => c.type === 'Ready')?.observedGeneration;
  return seen !== undefined && seen === r.metadata.generation
    ? r.status?.phase || 'Pending'
    : 'Pending';
}
