import { useState } from 'react';
import { Icon } from './Icon';

export interface Pager<T> {
  items: T[];
  page: number;
  pageCount: number;
  size: number;
  start: number;
  end: number;
  total: number;
  setPage: (page: number) => void;
  setSize: (size: number) => void;
}

/**
 * Slices a list that is already filtered by permission, scope and search.
 * A new `resetKey` returns to page 1. A shorter list falls back to its last page.
 */
export function usePagination<T>(list: T[], initialSize: number, resetKey = ''): Pager<T> {
  const [size, setSize] = useState(initialSize);
  const [state, setState] = useState({ page: 1, key: resetKey });
  if (state.key !== resetKey) setState({ page: 1, key: resetKey });
  const pageCount = Math.max(1, Math.ceil(list.length / size));
  const page = state.key === resetKey ? Math.min(state.page, pageCount) : 1;
  const offset = (page - 1) * size;
  const items = list.slice(offset, offset + size);
  return {
    items, page, pageCount, size,
    start: items.length ? offset + 1 : 0,
    end: offset + items.length,
    total: list.length,
    setPage: next => setState({ page: Math.min(Math.max(1, next), pageCount), key: resetKey }),
    setSize: next => { setSize(next); setState({ page: 1, key: resetKey }); },
  };
}

/** First, last and the neighbours of the current page. `null` marks a gap. */
function visiblePages(page: number, count: number): (number | null)[] {
  const wanted = [...new Set([1, page - 1, page, page + 1, count])].filter(n => n >= 1 && n <= count);
  return wanted.flatMap((n, i) => i && n - wanted[i - 1] > 1 ? [n - wanted[i - 1] === 2 ? n - 1 : null, n] : [n]);
}

export function Pagination({ pager, label, noun, sizes }: {
  pager: Pick<Pager<unknown>, 'page' | 'pageCount' | 'size' | 'start' | 'end' | 'total' | 'setPage' | 'setSize'>;
  /** Distinguishes several paginated lists on one page. */
  label: string;
  noun: string;
  sizes?: number[];
}) {
  const { page, pageCount, total } = pager;
  if (!total) return null;
  return <nav className="pagination" aria-label={label + ' pagination'}>
    <p aria-live="polite">Showing {pager.start}–{pager.end} of {total} {noun}</p>
    {sizes && total > Math.min(...sizes) && <label className="pagination-size">Rows
      <select aria-label={label + ' rows per page'} value={pager.size} onChange={e => pager.setSize(Number(e.target.value))}>
        {sizes.map(size => <option key={size}>{size}</option>)}
      </select>
    </label>}
    {pageCount > 1 && <div className="pagination-pages">
      <button type="button" className="icon-label pagination-step" disabled={page === 1} onClick={() => pager.setPage(page - 1)}><Icon name="previous" size={14} />Prev</button>
      {visiblePages(page, pageCount).map((n, i) => n === null
        ? <span key={'gap-' + i} aria-hidden="true">…</span>
        : <button key={n} type="button" data-page={n} aria-label={'Page ' + n} aria-current={n === page ? 'page' : undefined} onClick={() => pager.setPage(n)}>{n}</button>)}
      <button type="button" className="icon-label pagination-step" disabled={page === pageCount} onClick={() => pager.setPage(page + 1)}>Next<Icon name="next" size={14} /></button>
    </div>}
  </nav>;
}
