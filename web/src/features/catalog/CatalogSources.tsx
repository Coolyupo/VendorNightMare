import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { TableScroll } from '../../components/TableScroll';
import { reviewAccess } from '../../rbac/Can';
import {
  allReleasesPath,
  apiVersion,
  describeSourceStatus,
  formatTimestamp,
  group,
  listAllPages,
  sourcesPath,
  templatesPath,
  validateRepoUrl,
  type CatalogSource,
  type Release,
  type Template,
} from './resources';

const DNS_LABEL_RE = /^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/;

export function useCatalogSourcePermissions() {
  const list = useQuery({
    queryKey: ['catalog', 'sources-access', 'list'],
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) =>
      (await reviewAccess({ group, resource: 'catalogsources', verb: 'list' }, signal)).status
        ?.allowed === true,
  });

  const canList = list.data === true && !list.isError;

  const create = useQuery({
    queryKey: ['catalog', 'sources-access', 'create'],
    enabled: canList,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) =>
      (await reviewAccess({ group, resource: 'catalogsources', verb: 'create' }, signal)).status
        ?.allowed === true,
  });

  const patch = useQuery({
    queryKey: ['catalog', 'sources-access', 'patch'],
    enabled: canList,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) =>
      (await reviewAccess({ group, resource: 'catalogsources', verb: 'patch' }, signal)).status
        ?.allowed === true,
  });

  const del = useQuery({
    queryKey: ['catalog', 'sources-access', 'delete'],
    enabled: canList,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) =>
      (await reviewAccess({ group, resource: 'catalogsources', verb: 'delete' }, signal)).status
        ?.allowed === true,
  });

  return {
    checking: list.isPending,
    denied: list.isError || list.data === false,
    canList,
    canCreate: canList && create.data === true && !create.isError,
    canEdit: canList && patch.data === true && !patch.isError,
    canDelete: canList && del.data === true && !del.isError,
  };
}

interface AffectedReleaseRef {
  namespace: string;
  name: string;
}

async function fetchAffectedReleases(
  sourceName: string,
  signal?: AbortSignal,
): Promise<AffectedReleaseRef[]> {
  const review = await reviewAccess(
    { group, resource: 'catalogreleases', verb: 'list' },
    signal,
  );
  if (review?.status?.allowed !== true) {
    throw new Error(
      'Permission to list releases across all namespaces is required before deleting a source.',
    );
  }
  const [templates, releases] = await Promise.all([
    listAllPages<Template>(templatesPath, signal),
    listAllPages<Release>(allReleasesPath, signal),
  ]);
  const templateNames = new Set(
    templates
      .filter((t) => t.spec.sourceName === sourceName)
      .map((t) => t.metadata.name),
  );
  return releases
    .filter((r) => templateNames.has(r.spec.templateRef.name))
    .map((r) => ({
      namespace: r.metadata.namespace || 'default',
      name: r.metadata.name,
    }))
    .sort((a, b) =>
      `${a.namespace}/${a.name}`.localeCompare(`${b.namespace}/${b.name}`),
    );
}

function serializeAffected(list: AffectedReleaseRef[]): string {
  return list.map((r) => `${r.namespace}/${r.name}`).join('\n');
}

type SourcePermissions = ReturnType<typeof useCatalogSourcePermissions>;

/** Reads sources for users who may list them and reloads charts after each finished sync. */
export function useCatalogSources(
  permissions: SourcePermissions,
  active: boolean,
  onTemplatesChanged: () => Promise<unknown>,
) {
  const sourcesQuery = useQuery({
    queryKey: ['catalog', 'sources'],
    enabled: active && permissions.canList,
    queryFn: async ({ signal }): Promise<CatalogSource[]> =>
      (await api(sourcesPath(), 'GET', undefined, {}, signal)).items ?? [],
    refetchInterval: (q) => {
      const items = q.state.data ?? [];
      const active = items.some((s) => {
        const phase = describeSourceStatus(s).phase;
        return phase === 'Syncing' || phase === 'Pending';
      });
      return active ? 1_000 : 15_000;
    },
  });

  // Automatically refresh templates whenever a source finishes syncing or changes templateCount/lastSyncTime.
  const prevSyncSig = useRef<string>('');
  const syncSig = useMemo(
    () =>
      (sourcesQuery.data ?? [])
        .map((s) => {
          const st = describeSourceStatus(s);
          return `${s.metadata.name}:${s.metadata.generation ?? 0}:${st.phase}:${s.status?.lastSyncTime ?? ''}:${s.status?.templateCount ?? 0}`;
        })
        .sort()
        .join('|'),
    [sourcesQuery.data],
  );

  useEffect(() => {
    if (!syncSig) return;
    if (prevSyncSig.current && prevSyncSig.current !== syncSig) {
      void onTemplatesChanged();
    }
    prevSyncSig.current = syncSig;
  }, [syncSig, onTemplatesChanged]);

  return sourcesQuery;
}

/** Create button with its dialog, shared by the Charts and Sources views. */
export function AddCatalogSource({
  permissions,
  onTemplatesChanged,
}: {
  permissions: SourcePermissions;
  onTemplatesChanged: () => Promise<unknown>;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  if (!permissions.canCreate) return null;
  return (
    <>
      <button type="button" className="filled icon-label" onClick={() => setOpen(true)}>
        <Icon name="add" size={16} />
        Add source
      </button>
      {open && (
        <SourceEditorDialog
          mode="create"
          onClose={() => setOpen(false)}
          onSaved={async () => {
            setOpen(false);
            await client.invalidateQueries({ queryKey: ['catalog', 'sources'] });
            await onTemplatesChanged();
          }}
        />
      )}
    </>
  );
}

export function CatalogSources({
  permissions,
  sourcesQuery,
  onTemplatesChanged,
}: {
  permissions: SourcePermissions;
  sourcesQuery: ReturnType<typeof useCatalogSources>;
  onTemplatesChanged: () => Promise<unknown>;
}) {
  const client = useQueryClient();
  const [editing, setEditing] = useState<CatalogSource | null>(null);
  const [deleting, setDeleting] = useState<CatalogSource | null>(null);

  if (permissions.checking) {
    return (
      <section>
        <p role="status">Checking CatalogSource permissions…</p>
      </section>
    );
  }

  if (!permissions.canList) {
    return (
      <section>
        <p className="catalog-back">
          <Link to="/catalog">← Back to Catalog</Link>
        </p>
        <p>Access denied</p>
      </section>
    );
  }

  const sources = sourcesQuery.data ?? [];

  return (
    <section aria-label="Catalog sources">
      <header className="catalog-section-header">
        <h2>Chart sources</h2>
        <AddCatalogSource permissions={permissions} onTemplatesChanged={onTemplatesChanged} />
      </header>

      {sourcesQuery.error && <p role="alert">{sourcesQuery.error.message}</p>}

      {sourcesQuery.isLoading ? (
        <p role="status">Loading chart sources…</p>
      ) : sources.length === 0 ? (
        <p>No chart sources configured.</p>
      ) : (
        <TableScroll label="Chart sources table">
          <table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Display name</th>
                <th scope="col">URL</th>
                <th scope="col">Status</th>
                <th scope="col">Last sync</th>
                <th scope="col">Versions</th>
                <th scope="col">Details</th>
                {(permissions.canEdit || permissions.canDelete) && <th scope="col">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {sources.map((src) => {
                const status = describeSourceStatus(src);
                return (
                  <tr key={src.metadata.name}>
                    <th scope="row">{src.metadata.name}</th>
                    <td>{src.spec.displayName}</td>
                    <td className="catalog-url-cell">{src.spec.url}</td>
                    <td>
                      <span className={`catalog-source-badge catalog-source-${status.phase.toLowerCase()}`}>
                        {status.label}
                      </span>
                    </td>
                    <td>{formatTimestamp(src.status?.lastSyncTime)}</td>
                    <td>{src.status?.templateCount ?? 0}</td>
                    <td>{status.message || '—'}</td>
                    {(permissions.canEdit || permissions.canDelete) && (
                      <td>
                        <div className="catalog-row-actions">
                          {permissions.canEdit && (
                            <button
                              type="button"
                              onClick={() => setEditing(src)}
                            >
                              Edit
                            </button>
                          )}
                          {permissions.canDelete && (
                            <button type="button" onClick={() => setDeleting(src)}>
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      )}

      {editing && (
        <SourceEditorDialog
          mode="edit"
          source={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await client.invalidateQueries({ queryKey: ['catalog', 'sources'] });
            await onTemplatesChanged();
          }}
        />
      )}

      {deleting && (
        <DeleteSourceDialog
          source={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            setDeleting(null);
            await client.invalidateQueries({ queryKey: ['catalog', 'sources'] });
            await onTemplatesChanged();
            await client.invalidateQueries({ queryKey: ['catalog', 'releases'] });
          }}
        />
      )}
    </section>
  );
}

function SourceEditorDialog({
  mode,
  source,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  source?: CatalogSource;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(source?.metadata.name ?? '');
  const [displayName, setDisplayName] = useState(source?.spec.displayName ?? '');
  const [url, setUrl] = useState(source?.spec.url ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr('');
    const trimmedName = name.trim();
    const trimmedDisplay = displayName.trim();
    const trimmedUrl = url.trim();

    if (mode === 'create' && !DNS_LABEL_RE.test(trimmedName)) {
      setErr('Name must be lowercase letters, digits, or hyphens (1–63 characters).');
      return;
    }
    if (!trimmedDisplay) {
      setErr('Enter a display name.');
      return;
    }
    const urlError = validateRepoUrl(trimmedUrl);
    if (urlError) {
      setErr(urlError);
      return;
    }

    setBusy(true);
    try {
      if (mode === 'create') {
        await api(sourcesPath(), 'POST', {
          apiVersion,
          kind: 'CatalogSource',
          metadata: { name: trimmedName },
          spec: {
            displayName: trimmedDisplay,
            url: trimmedUrl,
            sourceType: 'helm-repo',
          },
        });
      } else {
        await api(
          sourcesPath(source!.metadata.name),
          'PATCH',
          {
            spec: {
              displayName: trimmedDisplay,
              url: trimmedUrl,
            },
          },
          { 'Content-Type': 'application/merge-patch+json' },
        );
      }
      await onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={mode === 'create' ? 'Add chart source' : `Edit ${source?.metadata.name}`}
      onClose={onClose}
      dismissible={!busy}
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        <div className="dialog-field">
          <label htmlFor="source-name">Name</label>
          <input
            id="source-name"
            value={name}
            disabled={mode === 'edit' || busy}
            onChange={(e) => setName(e.target.value)}
            placeholder="my-repo"
          />
        </div>
        <div className="dialog-field">
          <label htmlFor="source-display-name">Display name</label>
          <input
            id="source-display-name"
            value={displayName}
            disabled={busy}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="My Helm Repo"
          />
        </div>
        <div className="dialog-field">
          <label htmlFor="source-url">Repository URL</label>
          <input
            id="source-url"
            type="url"
            value={url}
            disabled={busy}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://charts.example.com"
          />
        </div>
        {err && <p role="alert">{err}</p>}
        <div className="dialog-actions">
          <button type="button" className="text" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="filled" disabled={busy}>
            {mode === 'create' ? 'Add source' : 'Save changes'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteSourceDialog({
  source,
  onClose,
  onDeleted,
}: {
  source: CatalogSource;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) {
  const sourceName = source.metadata.name;
  const sourceUid = source.metadata.uid;
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [affected, setAffected] = useState<AffectedReleaseRef[]>([]);
  const [checkError, setCheckError] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    setCheckError('');
    setSubmitError('');
    setConfirmText('');
    fetchAffectedReleases(sourceName, controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        setAffected(list);
        setStatus('ready');
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setCheckError(err instanceof Error ? err.message : String(err));
        setStatus('error');
      });
    return () => controller.abort();
  }, [sourceName]);

  const invalid = confirmText !== sourceName;

  async function submitDelete() {
    if (busy || status !== 'ready' || invalid) return;
    setBusy(true);
    setSubmitError('');
    try {
      const latestAffected = await fetchAffectedReleases(sourceName);
      if (serializeAffected(latestAffected) !== serializeAffected(affected)) {
        setAffected(latestAffected);
        setSubmitError(
          'Affected releases changed while this dialog was open. Review the updated list and confirm again.',
        );
        return;
      }
      await api(
        sourcesPath(sourceName),
        'DELETE',
        sourceUid
          ? {
              apiVersion: 'v1',
              kind: 'DeleteOptions',
              preconditions: { uid: sourceUid },
            }
          : undefined,
      );
      await onDeleted();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Delete ${sourceName}`} onClose={onClose} dismissible={!busy}>
      {status === 'loading' ? (
        <>
          <p role="status">Checking releases using charts from {sourceName}…</p>
          <div className="dialog-actions">
            <button type="button" className="text" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      ) : status === 'error' ? (
        <>
          <p role="alert">
            Unable to verify affected releases across namespaces ({checkError}). Deletion is
            disabled until impact can be checked.
          </p>
          <div className="dialog-actions">
            <button type="button" className="text" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitDelete();
          }}
        >
          <p>
            Deleting source <strong>{sourceName}</strong> will not remove Kubernetes resources
            already deployed by existing releases, but those releases will no longer be able to
            upgrade from this source.
          </p>
          {affected.length > 0 ? (
            <div className="catalog-affected">
              <p>
                <strong>
                  Releases currently using charts from this source ({affected.length}):
                </strong>
              </p>
              <ul>
                {affected.map((rel) => (
                  <li key={`${rel.namespace}/${rel.name}`}>
                    {rel.namespace}/{rel.name}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p>No active releases currently reference charts from this source.</p>
          )}
          <p>
            Type <strong>{sourceName}</strong> to confirm deletion.
          </p>
          <label className="dialog-field">
            Resource name
            <input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              disabled={busy}
            />
          </label>
          {invalid && <p>Enter the full name to confirm.</p>}
          {submitError && <p role="alert">{submitError}</p>}
          <div className="dialog-actions">
            <button type="button" className="text" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="danger" disabled={busy || invalid}>
              Delete
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
