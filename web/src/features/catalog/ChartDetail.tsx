import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { ChartIcon } from './CatalogBrowse';
import { Markdown } from './Markdown';
import {
  MAX_README_BYTES,
  byVersion,
  detailPath,
  formatTimestamp,
  safeHttpUrl,
  truncateUtf8Bytes,
  versionOrder,
  type ChartDetail as ChartDetailObject,
  type Template,
} from './resources';

export function ChartDetail({
  sourceName,
  chart,
  templates,
  templatesLoading,
  templatesError,
  canInstall,
  onInstall,
}: {
  sourceName: string;
  chart: string;
  templates: Template[];
  templatesLoading: boolean;
  templatesError: Error | null;
  canInstall: boolean;
  onInstall: (versions: Template[], selected: Template) => void;
}) {
  const versions = useMemo(
    () =>
      templates
        .filter((t) => t.spec.sourceName === sourceName && t.spec.chart === chart)
        .sort(byVersion),
    [templates, sourceName, chart],
  );

  const [selectedName, setSelectedName] = useState('');
  const latest = versions[0];
  const selected = versions.find((v) => v.metadata.name === selectedName) ?? latest;

  const detailRef = latest?.spec.detailRef;
  const detailQuery = useQuery<ChartDetailObject>({
    queryKey: ['catalog', 'detail', detailRef, latest?.spec.version, latest?.spec.digest],
    enabled: Boolean(latest && detailRef),
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => (q.state.status === 'error' ? 10_000 : false),
    queryFn: ({ signal }): Promise<ChartDetailObject> =>
      api(detailPath(detailRef!), 'GET', undefined, {}, signal),
  });

  const detailCheck = useMemo(() => {
    if (!latest || !detailQuery.data) return { matched: false, mismatch: false };
    const d = detailQuery.data.spec;
    if (d.sourceName !== sourceName || d.chart !== chart) {
      return { matched: false, mismatch: true };
    }
    const tiedLatest = versions.filter(
      (v) => versionOrder(v.spec.version, latest.spec.version) === 0,
    );
    const matchesTop = tiedLatest.some(
      (v) => v.spec.version === d.version && v.spec.digest === d.digest,
    );
    return { matched: matchesTop, mismatch: !matchesTop };
  }, [latest, versions, detailQuery.data, sourceName, chart]);

  if (templatesError) {
    return (
      <section>
        <p className="catalog-back">
          <Link to="/catalog">← Back to Catalog</Link>
        </p>
        <p role="alert">{templatesError.message}</p>
      </section>
    );
  }

  if (templatesLoading) {
    return (
      <section>
        <p className="catalog-back">
          <Link to="/catalog">← Back to Catalog</Link>
        </p>
        <p role="status">Loading chart details…</p>
      </section>
    );
  }

  if (!latest || !selected) {
    return (
      <section>
        <p className="catalog-back">
          <Link to="/catalog">← Back to Catalog</Link>
        </p>
        <h2>Chart not found</h2>
        <p>
          Chart <strong>{chart}</strong> from source <strong>{sourceName}</strong> was not found.
        </p>
      </section>
    );
  }

  const safeHome = safeHttpUrl(selected.spec.home);
  const safeSources = (selected.spec.sources ?? [])
    .map((u) => safeHttpUrl(u))
    .filter((u): u is string => Boolean(u));
  const maintainers = (selected.spec.maintainers ?? []).filter((m) => Boolean(m.name?.trim()));

  const detailSpec = detailCheck.matched ? detailQuery.data?.spec : undefined;
  const readmeResult = detailSpec?.readme
    ? truncateUtf8Bytes(detailSpec.readme, MAX_README_BYTES)
    : null;
  const isTruncated = Boolean(detailSpec?.readmeTruncated || readmeResult?.truncated);
  const viewingOlderVersion = selected.metadata.name !== latest.metadata.name;

  return (
    <div className="catalog-detail">
      <p className="catalog-back">
        <Link to="/catalog">← Back to Catalog</Link>
      </p>

      <section className="catalog-detail-hero" aria-label="Chart summary">
        <div className="catalog-detail-head">
          <ChartIcon icon={selected.spec.icon} />
          <div className="catalog-detail-titles">
            <h2>{selected.spec.displayName}</h2>
            <p className="catalog-detail-sub">
              <span>{selected.spec.sourceName}</span>
              <span> · {selected.spec.chart}</span>
              {selected.spec.category && <span> · {selected.spec.category}</span>}
            </p>
            {selected.spec.description && <p>{selected.spec.description}</p>}
          </div>
        </div>

        <div className="catalog-detail-controls">
          <div className="field">
            <label htmlFor="chart-detail-version">Version</label>
            <select
              id="chart-detail-version"
              value={selected.metadata.name}
              onChange={(e) => setSelectedName(e.target.value)}
            >
              {versions.map((v) => (
                <option key={v.metadata.name} value={v.metadata.name}>
                  {v.spec.version}
                  {v.spec.created ? ` (${formatTimestamp(v.spec.created)})` : ''}
                </option>
              ))}
            </select>
          </div>

          {canInstall && (
            <button
              type="button"
              className="filled"
              onClick={() => onInstall(versions, selected)}
            >
              Install
            </button>
          )}
        </div>
      </section>

      <div className="catalog-detail-layout">
        <aside className="catalog-detail-meta">
          <section aria-label="Chart metadata">
            <h3>Chart information</h3>
            <dl className="catalog-facts">
              <dt>Source</dt>
              <dd>{selected.spec.sourceName}</dd>
              <dt>Chart version</dt>
              <dd>{selected.spec.version}</dd>
              {selected.spec.created && (
                <>
                  <dt>Published</dt>
                  <dd>{formatTimestamp(selected.spec.created)}</dd>
                </>
              )}
              {selected.spec.appVersion && (
                <>
                  <dt>App version</dt>
                  <dd>{selected.spec.appVersion}</dd>
                </>
              )}
              {selected.spec.kubeVersion && (
                <>
                  <dt>Kubernetes version</dt>
                  <dd>{selected.spec.kubeVersion}</dd>
                </>
              )}
              {selected.spec.category && (
                <>
                  <dt>Category</dt>
                  <dd>{selected.spec.category}</dd>
                </>
              )}
              {safeHome && (
                <>
                  <dt>Home</dt>
                  <dd>
                    <a href={safeHome} target="_blank" rel="noopener noreferrer">
                      {safeHome}
                    </a>
                  </dd>
                </>
              )}
            </dl>

            {safeSources.length > 0 && (
              <div className="catalog-meta-block">
                <h4>Source links</h4>
                <ul className="catalog-meta-list">
                  {safeSources.map((src) => (
                    <li key={src}>
                      <a href={src} target="_blank" rel="noopener noreferrer">
                        {src}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {maintainers.length > 0 && (
              <div className="catalog-meta-block">
                <h4>Maintainers</h4>
                <ul className="catalog-meta-list">
                  {maintainers.map((m, idx) => {
                    const url = safeHttpUrl(m.url);
                    return (
                      <li key={`${m.name}:${idx}`}>
                        {url ? (
                          <a href={url} target="_blank" rel="noopener noreferrer">
                            {m.name}
                          </a>
                        ) : (
                          <span>{m.name}</span>
                        )}
                        {m.email && <span className="catalog-muted"> ({m.email})</span>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>
        </aside>

        <div className="catalog-detail-main">
          {viewingOlderVersion && (
            <p className="catalog-note" role="note">
              README and default values reflect the latest version ({latest.spec.version}).
            </p>
          )}

          <section aria-label="README">
            <h3>README</h3>
            {!detailRef ? (
              <p className="catalog-muted">
                README and default values are not available for this chart.
              </p>
            ) : detailQuery.isPending ? (
              <p role="status">Loading chart documentation…</p>
            ) : detailQuery.isError || detailCheck.mismatch ? (
              <div className="catalog-detail-retry">
                <p role="alert">
                  {detailCheck.mismatch
                    ? 'Chart details are temporarily out of sync with the latest version.'
                    : `Chart details are currently unavailable: ${detailQuery.error?.message || 'Unknown error'}`}
                </p>
                <button type="button" onClick={() => void detailQuery.refetch()}>
                  Retry
                </button>
              </div>
            ) : (
              <>
                {isTruncated && (
                  <p className="catalog-note" role="note">
                    README exceeds 128 KiB and has been truncated.
                  </p>
                )}
                {readmeResult?.text ? (
                  <Markdown content={readmeResult.text} />
                ) : (
                  <p className="catalog-muted">This chart does not include a README.</p>
                )}
              </>
            )}
          </section>

          {detailRef && detailCheck.matched && (detailSpec?.defaultValues || detailSpec?.defaultValuesOmitted) && (
            <section aria-label="Default values">
              <h3>Default values</h3>
              {detailSpec.defaultValuesOmitted ? (
                <p className="catalog-note" role="note">
                  Default values were omitted because values.yaml exceeds the size limit.
                </p>
              ) : (
                <pre className="catalog-values">
                  <code>{detailSpec.defaultValues}</code>
                </pre>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
