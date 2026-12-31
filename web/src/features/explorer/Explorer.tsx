import { useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { Resource } from '../../api/discovery';
import { Icon } from '../../components/Icon';
import { Pagination, usePagination } from '../../components/Pagination';
import { reviewAccess } from '../../rbac/Can';
import { Resources } from '../Resources';
import {
  explorerPath,
  filterAndGroupResources,
  isExcludedResource,
  parseExplorerPath,
  resourceKey,
  type GroupedResources,
} from './groups';
import './explorer.css';

const SSAR_CONCURRENCY = 8;

type ClusterCheckState = 'allowed' | 'denied' | 'error';

export interface ExplorerProps {
  resources: Resource[];
  isLoading: boolean;
  namespace?: string;
  pathname: string;
}

/** `group` holds only resources the user may list, so the count and pages reveal nothing else. */
function ExplorerGroup({ group, duplicateKinds, search }: {
  group: GroupedResources;
  duplicateKinds: Set<string>;
  search: string;
}) {
  const pager = usePagination(group.items, 6, search.trim());
  return (
    <section aria-label={group.category}>
      <header>
        <h2>{group.category}</h2>
        <span className="chip mono">{group.items.length} {group.items.length === 1 ? 'kind' : 'kinds'}</span>
      </header>
      <ul className="explorer-grid">
        {pager.items.map((r) => {
          const groupLabel = r.group || 'core';
          const heading = duplicateKinds.has(r.kind) ? `${r.kind} (${groupLabel})` : r.kind;
          return (
            <li key={resourceKey(r.group, r.name)}>
              <Link className="explorer-card" to={explorerPath(r)}>
                <span className="explorer-card-title">{heading}</span>
                <span className="explorer-card-meta">
                  {r.name} · {groupLabel} · {r.version}
                </span>
                <span className={`chip${r.namespaced ? ' explorer-namespaced' : ''}`}>
                  {r.namespaced ? 'Namespaced' : 'Cluster'}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {pager.pageCount > 1 && <Pagination pager={pager} label={group.category} noun="kinds" />}
    </section>
  );
}

export function Explorer({ resources, isLoading, namespace, pathname }: ExplorerProps) {
  const [search, setSearch] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const [accessMap, setAccessMap] = useState<Record<string, ClusterCheckState>>({});
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  const eligible = useMemo(
    () => resources.filter((r) => !isExcludedResource(r.group, r.name)),
    [resources],
  );

  const clusterResources = useMemo(
    () => eligible.filter((r) => !r.namespaced),
    [eligible],
  );

  const clusterSignature = useMemo(
    () => clusterResources.map((r) => resourceKey(r.group, r.name)).sort().join('|'),
    [clusterResources],
  );

  useEffect(() => {
    if (clusterResources.length === 0) {
      setAccessMap({});
      setProgress({ done: 0, total: 0 });
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setAccessMap({});
    setProgress({ done: 0, total: clusterResources.length });

    let nextIndex = 0;
    let completed = 0;

    async function worker() {
      while (!cancelled) {
        const idx = nextIndex++;
        if (idx >= clusterResources.length) return;
        const r = clusterResources[idx];
        const key = resourceKey(r.group, r.name);
        let outcome: ClusterCheckState = 'error';
        try {
          const res = await reviewAccess(
            { group: r.group, resource: r.name, verb: 'list' },
            controller.signal,
          );
          outcome = res?.status?.allowed === true ? 'allowed' : 'denied';
        } catch {
          if (cancelled || controller.signal.aborted) return;
          outcome = 'error';
        }
        if (cancelled) return;
        completed += 1;
        setAccessMap((prev) => ({ ...prev, [key]: outcome }));
        setProgress({ done: completed, total: clusterResources.length });
      }
    }

    const workerCount = Math.min(SSAR_CONCURRENCY, clusterResources.length);
    for (let i = 0; i < workerCount; i++) {
      void worker();
    }

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [clusterSignature, retryCount, clusterResources]);

  const parsed = useMemo(() => parseExplorerPath(pathname), [pathname]);

  const failedClusterCount = useMemo(
    () =>
      clusterResources.filter((r) => accessMap[resourceKey(r.group, r.name)] === 'error').length,
    [clusterResources, accessMap],
  );

  const visibleResources = useMemo(
    () =>
      eligible.filter(
        (r) => r.namespaced || accessMap[resourceKey(r.group, r.name)] === 'allowed',
      ),
    [eligible, accessMap],
  );

  const { groups, duplicateKinds } = useMemo(
    () => filterAndGroupResources(visibleResources, search),
    [visibleResources, search],
  );

  if (parsed.mode === 'invalid') {
    return (
      <section>
        <p className="explorer-back">
          <Link to="/explorer">← Back to Explorer</Link>
        </p>
        <p>Unknown Explorer path.</p>
      </section>
    );
  }

  if (parsed.mode === 'detail') {
    // Reject excluded resources immediately before any API request can occur.
    if (isExcludedResource(parsed.group, parsed.name)) {
      return (
        <section>
          <p className="explorer-back">
            <Link to="/explorer">← Back to Explorer</Link>
          </p>
          <p>This resource has its own dedicated page and is not available in Explorer.</p>
        </section>
      );
    }

    if (isLoading) {
      return (
        <section>
          <p className="explorer-back">
            <Link to="/explorer">← Back to Explorer</Link>
          </p>
          <p role="status">Discovering resources…</p>
        </section>
      );
    }

    const resource = eligible.find(
      (r) => r.group === parsed.group && r.name === parsed.name,
    );
    if (!resource) {
      return (
        <section>
          <p className="explorer-back">
            <Link to="/explorer">← Back to Explorer</Link>
          </p>
          <p>Resource not found.</p>
        </section>
      );
    }

    if (!resource.namespaced) {
      const state = accessMap[resourceKey(resource.group, resource.name)];
      if (!state) {
        return (
          <section>
            <p className="explorer-back">
              <Link to="/explorer">← Back to Explorer</Link>
            </p>
            <p role="status">Checking resource permissions…</p>
          </section>
        );
      }
      if (state === 'denied') {
        return (
          <section>
            <p className="explorer-back">
              <Link to="/explorer">← Back to Explorer</Link>
            </p>
            <p>Access denied</p>
          </section>
        );
      }
      if (state === 'error') {
        return (
          <section>
            <p className="explorer-back">
              <Link to="/explorer">← Back to Explorer</Link>
            </p>
            <p role="alert">Could not verify permission for this cluster resource.</p>
            <button type="button" onClick={() => setRetryCount((c) => c + 1)}>
              Retry permission check
            </button>
          </section>
        );
      }
    }

    if (resource.namespaced && !namespace) {
      return (
        <section>
          <p className="explorer-back">
            <Link to="/explorer">← Back to Explorer</Link>
          </p>
          <p>No project is selected for this resource.</p>
        </section>
      );
    }

    return (
      <div className="explorer-detail">
        <p className="explorer-back">
          <Link to="/explorer">← Back to Explorer</Link>
        </p>
        <Resources
          key={[resource.group, resource.version, resource.name, namespace || ''].join(':')}
          r={resource}
          ns={namespace || ''}
        />
      </div>
    );
  }

  return (
    <div className="explorer">
      <section aria-label="Explorer search" className="explorer-search">
        <div className="field explorer-search-bar">
          <label htmlFor="explorer-search">Search resources</label>
          <div className="search-field">
            <Icon name="search" size={18} />
            <input
              id="explorer-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by kind, resource name, or API group"
            />
          </div>
          {search && (
            <button type="button" className="text" onClick={() => setSearch('')}>
              Clear
            </button>
          )}
        </div>

        {progress.total > 0 && progress.done < progress.total && (
          <p role="status" className="explorer-status">
            Checking cluster resource permissions ({progress.done}/{progress.total})…
          </p>
        )}

        {failedClusterCount > 0 && (
          <div className="explorer-retry-row">
            <p role="alert">
              Could not check permissions for {failedClusterCount} cluster{' '}
              {failedClusterCount === 1 ? 'resource' : 'resources'}.
            </p>
            <button type="button" onClick={() => setRetryCount((c) => c + 1)}>
              Retry
            </button>
          </div>
        )}
      </section>

      {isLoading ? (
        <section>
          <p role="status">Discovering resources…</p>
        </section>
      ) : groups.length === 0 ? (
        <section>
          <p className="explorer-empty">
            {search.trim()
              ? `No resources match "${search.trim()}".`
              : 'No resources available in Explorer.'}
          </p>
        </section>
      ) : (
        groups.map((group) => (
          <ExplorerGroup key={group.category} group={group} duplicateKinds={duplicateKinds} search={search} />
        ))
      )}
    </div>
  );
}
