import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import './EventsPanel.css';

export interface K8sEventRef {
  kind?: string;
  name?: string;
  namespace?: string;
  uid?: string;
}

export interface K8sEvent {
  metadata?: {
    uid?: string;
    name?: string;
    namespace?: string;
    creationTimestamp?: string;
  };
  type?: string;
  reason?: string;
  message?: string;
  note?: string;
  count?: number;
  deprecatedCount?: number;
  eventTime?: string | null;
  lastTimestamp?: string | null;
  firstTimestamp?: string | null;
  deprecatedLastTimestamp?: string | null;
  deprecatedFirstTimestamp?: string | null;
  series?: {
    count?: number;
    lastObservedTime?: string | null;
  } | null;
  involvedObject?: K8sEventRef;
  regarding?: K8sEventRef;
}

export interface EventTargetFilter {
  uid?: string;
  namespace?: string;
  kind?: string;
  name?: string;
}

export interface NormalizedEvent {
  id: string;
  timestampMs: number;
  timestampIso: string;
  type: string;
  isWarning: boolean;
  reason: string;
  namespace: string;
  objectLabel: string;
  objectKind: string;
  objectName: string;
  objectNamespace: string;
  objectUid: string;
  message: string;
  count: number;
}

export interface EventsPanelProps {
  events: K8sEvent[];
  showNamespace?: boolean;
  namespace?: string;
  target?: EventTargetFilter;
  scopeKey?: string;
  title?: string;
  loading?: boolean;
  error?: string | null;
  emptyMessage?: string;
  maxItems?: number;
}

export function resolveEventTimestamp(event: K8sEvent): { ms: number; iso: string } {
  const candidates = [
    event.eventTime,
    event.series?.lastObservedTime,
    event.lastTimestamp,
    event.deprecatedLastTimestamp,
    event.firstTimestamp,
    event.deprecatedFirstTimestamp,
    event.metadata?.creationTimestamp,
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      return { ms, iso: new Date(ms).toISOString() };
    }
  }
  return { ms: 0, iso: '' };
}

export function resolveEventCount(event: K8sEvent): number {
  const candidates = [event.series?.count, event.count, event.deprecatedCount];
  for (const value of candidates) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return Math.floor(value);
    }
  }
  return 1;
}

export function normalizeEvent(event: K8sEvent, fallbackIndex: number): NormalizedEvent {
  const { ms, iso } = resolveEventTimestamp(event);
  const ref = event.involvedObject ?? event.regarding;
  const namespace = event.metadata?.namespace ?? ref?.namespace ?? '';
  const objectKind = ref?.kind ?? '';
  const objectName = ref?.name ?? '';
  const objectNamespace = ref?.namespace ?? namespace;
  const objectUid = ref?.uid ?? '';
  const objectLabel =
    objectKind && objectName ? `${objectKind}/${objectName}` : objectName || objectKind || '—';
  const type = event.type?.trim() || 'Normal';
  const isWarning = type.toLowerCase() === 'warning';
  const baseId =
    event.metadata?.uid?.trim() ||
    (event.metadata?.name ? `${namespace}/${event.metadata.name}` : `event-${fallbackIndex}`);

  return {
    id: baseId,
    timestampMs: ms,
    timestampIso: iso,
    type,
    isWarning,
    reason: event.reason?.trim() || '—',
    namespace,
    objectLabel,
    objectKind,
    objectName,
    objectNamespace,
    objectUid,
    message: event.message ?? event.note ?? '—',
    count: resolveEventCount(event),
  };
}

export function matchesEventFilter(
  ev: NormalizedEvent,
  namespace?: string,
  target?: EventTargetFilter,
): boolean {
  if (namespace && ev.namespace !== namespace && ev.objectNamespace !== namespace) {
    return false;
  }
  if (!target) return true;
  if (target.uid) {
    if (ev.objectUid) return ev.objectUid === target.uid;
    if (!target.kind && !target.name) return false;
  }
  if (target.namespace && ev.objectNamespace !== target.namespace && ev.namespace !== target.namespace) {
    return false;
  }
  if (target.kind && ev.objectKind !== target.kind) return false;
  if (target.name && ev.objectName !== target.name) return false;
  return true;
}

export function prepareEvents(
  events: K8sEvent[],
  options: {
    namespace?: string;
    target?: EventTargetFilter;
    maxItems?: number;
    warningsOnly?: boolean;
  } = {},
): {
  items: NormalizedEvent[];
  totalInScope: number;
  cappedCount: number;
  truncated: boolean;
} {
  const maxItems = options.maxItems ?? 500;
  const seen = new Map<string, number>();
  const normalized = events.map((ev, index) => {
    const item = normalizeEvent(ev, index);
    const count = seen.get(item.id) ?? 0;
    seen.set(item.id, count + 1);
    return {
      item: count === 0 ? item : { ...item, id: `${item.id}#${count}` },
      index,
    };
  });

  const scoped = normalized.filter(({ item }) =>
    matchesEventFilter(item, options.namespace, options.target),
  );
  const totalInScope = scoped.length;

  scoped.sort((a, b) => {
    if (b.item.timestampMs !== a.item.timestampMs) {
      return b.item.timestampMs - a.item.timestampMs;
    }
    return a.index - b.index;
  });

  const latest = scoped.slice(0, maxItems).map(({ item }) => item);
  const items = options.warningsOnly ? latest.filter((item) => item.isWarning) : latest;

  return {
    items,
    totalInScope,
    cappedCount: latest.length,
    truncated: totalInScope > maxItems,
  };
}

function formatEventTime(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}Z`;
}

interface ScrollAnchor {
  pinnedToTop: boolean;
  ids: string[];
  offsetTop: number;
  scrollTop: number;
}

export function EventsPanel({
  events,
  showNamespace = false,
  namespace,
  target,
  scopeKey,
  title = 'Events',
  loading = false,
  error = null,
  emptyMessage = 'No events recorded.',
  maxItems = 500,
}: EventsPanelProps) {
  const [warningsOnly, setWarningsOnly] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<ScrollAnchor>({
    pinnedToTop: true,
    ids: [],
    offsetTop: 0,
    scrollTop: 0,
  });

  const effectiveScopeKey = [
    scopeKey ?? '',
    namespace ?? '',
    target?.uid ?? '',
    target?.namespace ?? '',
    target?.kind ?? '',
    target?.name ?? '',
  ].join('|');

  const prevContextRef = useRef({ scope: effectiveScopeKey, warningsOnly });

  const { items, totalInScope, cappedCount, truncated } = useMemo(
    () => prepareEvents(events, { namespace, target, maxItems, warningsOnly }),
    [events, namespace, target, maxItems, warningsOnly],
  );

  function captureAnchor() {
    const container = scrollRef.current;
    if (!container) return;
    if (container.scrollTop <= 2) {
      anchorRef.current = { pinnedToTop: true, ids: [], offsetTop: 0, scrollTop: 0 };
      return;
    }

    const rows = Array.from(container.querySelectorAll<HTMLTableRowElement>('tbody tr[data-event-id]'));
    if (rows.length === 0) return;

    const containerRect = container.getBoundingClientRect();
    const thead = container.querySelector('thead');
    const headerHeight = thead ? thead.getBoundingClientRect().height : 0;

    if (containerRect.height > 0) {
      const visibleTop = containerRect.top + headerHeight;
      let firstIdx = rows.findIndex((row) => row.getBoundingClientRect().bottom > visibleTop);
      if (firstIdx < 0) firstIdx = rows.length - 1;
      const firstRow = rows[firstIdx];
      anchorRef.current = {
        pinnedToTop: false,
        ids: rows.slice(firstIdx).map((r) => r.dataset.eventId || ''),
        offsetTop: firstRow.getBoundingClientRect().top - containerRect.top,
        scrollTop: container.scrollTop,
      };
    } else {
      let firstIdx = rows.findIndex(
        (row) => row.offsetTop + row.offsetHeight > container.scrollTop,
      );
      if (firstIdx < 0) firstIdx = rows.length - 1;
      const firstRow = rows[firstIdx];
      anchorRef.current = {
        pinnedToTop: false,
        ids: rows.slice(firstIdx).map((r) => r.dataset.eventId || ''),
        offsetTop: firstRow.offsetTop - container.scrollTop,
        scrollTop: container.scrollTop,
      };
    }
  }

  useLayoutEffect(() => {
    const container = scrollRef.current;
    const contextChanged =
      prevContextRef.current.scope !== effectiveScopeKey ||
      prevContextRef.current.warningsOnly !== warningsOnly;
    prevContextRef.current = { scope: effectiveScopeKey, warningsOnly };

    if (contextChanged) {
      if (container) container.scrollTop = 0;
      anchorRef.current = { pinnedToTop: true, ids: [], offsetTop: 0, scrollTop: 0 };
      return;
    }

    if (!container) return;
    const anchor = anchorRef.current;
    if (anchor.pinnedToTop || anchor.ids.length === 0) return;

    const rows = Array.from(container.querySelectorAll<HTMLTableRowElement>('tbody tr[data-event-id]'));
    const byId = new Map<string, HTMLTableRowElement>();
    for (const row of rows) {
      const id = row.dataset.eventId;
      if (id) byId.set(id, row);
    }

    let matchedRow: HTMLTableRowElement | undefined;
    for (const id of anchor.ids) {
      const found = byId.get(id);
      if (found) {
        matchedRow = found;
        break;
      }
    }

    if (matchedRow) {
      const containerRect = container.getBoundingClientRect();
      if (containerRect.height > 0) {
        const currentOffset = matchedRow.getBoundingClientRect().top - containerRect.top;
        const delta = currentOffset - anchor.offsetTop;
        if (Math.abs(delta) > 0.5) {
          container.scrollTop += delta;
        }
      } else if (matchedRow.offsetTop > 0) {
        container.scrollTop = Math.max(0, matchedRow.offsetTop - anchor.offsetTop);
      }
      const matchedIdx = rows.indexOf(matchedRow);
      if (matchedIdx >= 0) {
        anchorRef.current = {
          pinnedToTop: container.scrollTop <= 2,
          ids: rows.slice(matchedIdx).map((r) => r.dataset.eventId || ''),
          offsetTop:
            containerRect.height > 0
              ? matchedRow.getBoundingClientRect().top - containerRect.top
              : matchedRow.offsetTop - container.scrollTop,
          scrollTop: container.scrollTop,
        };
      }
    } else {
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      container.scrollTop = Math.min(anchor.scrollTop, maxScroll);
      anchorRef.current = {
        ...anchor,
        scrollTop: container.scrollTop,
      };
    }
  }, [items, effectiveScopeKey, warningsOnly]);

  const summaryText = truncated
    ? warningsOnly
      ? `Showing ${items.length} Warning events (from latest ${cappedCount} of ${totalInScope} total events)`
      : `Showing latest ${cappedCount} of ${totalInScope} events`
    : warningsOnly
      ? `Showing ${items.length} Warning events of ${totalInScope}`
      : `${totalInScope} ${totalInScope === 1 ? 'event' : 'events'}`;

  return (
    <section className="events-panel" aria-label={title}>
      <header className="events-header">
        <div className="events-title-group">
          <h2>{title}</h2>
          <p className="events-summary">{summaryText}</p>
        </div>
        <button
          type="button"
          className="events-filter"
          aria-pressed={warningsOnly}
          onClick={() => setWarningsOnly((prev) => !prev)}
        >
          Warnings only
        </button>
      </header>

      {error && (
        <p role="alert" className="events-error">
          {error}
        </p>
      )}

      {loading && items.length === 0 ? (
        <p className="events-empty">Loading events…</p>
      ) : items.length === 0 ? (
        <p className="events-empty">
          {warningsOnly && totalInScope > 0 ? 'No Warning events in the latest window.' : emptyMessage}
        </p>
      ) : (
        <div
          ref={scrollRef}
          className="events-scroll"
          role="region"
          aria-label={`${title} list`}
          tabIndex={0}
          onScroll={captureAnchor}
        >
          <table className="events-table">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Type</th>
                {showNamespace && <th scope="col">Namespace</th>}
                <th scope="col">Reason</th>
                <th scope="col">Object</th>
                <th scope="col">Message</th>
                <th scope="col">Count</th>
              </tr>
            </thead>
            <tbody>
              {items.map((ev) => (
                <tr
                  key={ev.id}
                  data-event-id={ev.id}
                  className={ev.isWarning ? 'events-row-warning' : undefined}
                >
                  <td className="events-time">
                    {ev.timestampIso ? (
                      <time dateTime={ev.timestampIso} title={ev.timestampIso}>
                        {formatEventTime(ev.timestampIso)}
                      </time>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <span
                      className={
                        ev.isWarning ? 'events-badge events-badge-warning' : 'events-badge events-badge-normal'
                      }
                    >
                      {ev.isWarning && (
                        <svg
                          aria-hidden="true"
                          data-icon=""
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                          <path d="M12 9v4M12 17h.01" />
                        </svg>
                      )}
                      {ev.type}
                    </span>
                  </td>
                  {showNamespace && <td>{ev.namespace || '—'}</td>}
                  <td>{ev.reason}</td>
                  <td>{ev.objectLabel}</td>
                  <td className="events-message">{ev.message}</td>
                  <td className="events-count">{ev.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
