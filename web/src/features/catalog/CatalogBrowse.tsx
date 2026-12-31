import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Icon } from '../../components/Icon';
import { Pagination, usePagination } from '../../components/Pagination';
import {
  catalogChartPath,
  safeHttpUrl,
  type ChartGroup,
} from './resources';

export function ChartIcon({ icon, alt = '' }: { icon?: string; alt?: string }) {
  const safeUrl = safeHttpUrl(icon);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (safeUrl && failedUrl !== safeUrl) {
    return (
      <span className="catalog-icon">
        <img
          src={safeUrl}
          alt={alt}
          className="catalog-icon-img"
          onError={() => setFailedUrl(safeUrl)}
        />
      </span>
    );
  }

  return (
    <span className="catalog-icon catalog-icon-fallback" aria-hidden="true" data-fallback-icon="">
      <Icon name="catalog" />
    </span>
  );
}

export function CatalogBrowse({
  available,
  isLoading,
  error,
  canInstall,
  onInstall,
}: {
  available: ChartGroup[];
  isLoading: boolean;
  error: Error | null;
  canInstall: boolean;
  onInstall: (group: ChartGroup) => void;
}) {
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');

  const sources = useMemo(
    () => [...new Set(available.map((g) => g.sourceName))].sort((a, b) => a.localeCompare(b)),
    [available],
  );
  const categories = useMemo(
    () =>
      [
        ...new Set(
          available
            .map((g) => g.versions[0]?.spec.category?.trim())
            .filter((c): c is string => Boolean(c)),
        ),
      ].sort((a, b) => a.localeCompare(b)),
    [available],
  );

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return available.filter((group) => {
      const latest = group.versions[0];
      if (sourceFilter && group.sourceName !== sourceFilter) return false;
      if (categoryFilter && (latest.spec.category?.trim() || '') !== categoryFilter) return false;
      if (term) {
        const hay = [
          latest.spec.displayName,
          latest.spec.chart,
          latest.spec.description ?? '',
        ]
          .join('\n')
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [available, query, sourceFilter, categoryFilter]);

  const pager = usePagination(filtered, 8, JSON.stringify([query.trim(), sourceFilter, categoryFilter]));
  const hasFilters = Boolean(query.trim() || sourceFilter || categoryFilter);

  return (
    <section aria-label="Charts" className="catalog-browse">
      <header className="catalog-section-header">
        <h2>Charts</h2>
      </header>

      {error ? (
        <p role="alert">{error.message}</p>
      ) : isLoading ? (
        <p role="status">Loading charts…</p>
      ) : available.length === 0 ? (
        <p>No charts available. A platform administrator can add a CatalogSource.</p>
      ) : (
        <>
          <div className="catalog-filters" role="search" aria-label="Filter charts">
            <div className="search-field">
              <Icon name="search" size={18} />
              <input
                type="search"
                aria-label="Search charts"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search charts by name or description…"
              />
            </div>

            <div className="pill-field">
              <label htmlFor="catalog-source-filter">Source</label>
              <select
                id="catalog-source-filter"
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
              >
                <option value="">All</option>
                {sources.map((src) => (
                  <option key={src} value={src}>
                    {src}
                  </option>
                ))}
              </select>
            </div>

            <div className="pill-field">
              <label htmlFor="catalog-category-filter">Category</label>
              <select
                id="catalog-category-filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option value="">All</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="pill-field">
              <label htmlFor="catalog-page-size">Per page</label>
              <select
                id="catalog-page-size"
                value={pager.size}
                onChange={(e) => pager.setSize(Number(e.target.value))}
              >
                {[8, 16, 32].map((size) => <option key={size}>{size}</option>)}
              </select>
            </div>

            {hasFilters && (
              <button
                type="button"
                className="text"
                onClick={() => {
                  setQuery('');
                  setSourceFilter('');
                  setCategoryFilter('');
                }}
              >
                Clear filters
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <p className="catalog-empty">
              No charts match your current search and filter criteria.
            </p>
          ) : (
            <div className="catalog-grid">
              {pager.items.map((group) => {
                const latest = group.versions[0];
                const { displayName, version, appVersion, sourceName, category, description, icon } =
                  latest.spec;
                return (
                  <article key={group.key} className="catalog-card">
                    <div className="catalog-card-head">
                      <ChartIcon icon={icon} />
                      <div className="catalog-card-titles">
                        <h3>
                          <Link
                            to={catalogChartPath(sourceName, latest.spec.chart)}
                            className="catalog-card-link"
                          >
                            {displayName}
                          </Link>
                        </h3>
                        <p className="catalog-card-meta">
                          <span>v{version}</span>
                          {appVersion && <span> · App {appVersion}</span>}
                        </p>
                      </div>
                    </div>

                    {category && <span className="catalog-chip">{category}</span>}
                    {description && <p className="catalog-card-desc" title={description}>{description}</p>}

                    <div className="catalog-card-actions">
                      <span className="catalog-card-source">{sourceName}</span>
                      {canInstall && (
                        <button
                          type="button"
                          className="filled"
                          aria-label={'Install ' + displayName}
                          onClick={() => onInstall(group)}
                        >
                          Install
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          <Pagination pager={pager} label="Charts" noun="charts" />
        </>
      )}
    </section>
  );
}
