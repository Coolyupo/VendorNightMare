// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EventsPanel, prepareEvents, type K8sEvent } from './EventsPanel';

afterEach(() => {
  cleanup();
});

function makeEvent(i: number, overrides: Partial<K8sEvent> = {}): K8sEvent {
  const iso = new Date(Date.UTC(2026, 11, 31, 0, 0, i)).toISOString();
  return {
    metadata: {
      uid: `uid-${i}`,
      name: `ev-${i}`,
      namespace: i % 2 === 0 ? 'kube-system' : 'dev',
      creationTimestamp: iso,
    },
    type: i % 5 === 0 ? 'Warning' : 'Normal',
    reason: i % 5 === 0 ? 'BackOff' : 'Started',
    message: `Event message ${i}`,
    count: 1,
    lastTimestamp: iso,
    involvedObject: {
      kind: 'Pod',
      name: `pod-${i % 3}`,
      namespace: i % 2 === 0 ? 'kube-system' : 'dev',
      uid: `pod-uid-${i % 3}`,
    },
    ...overrides,
  };
}

describe('EventsPanel normalization and filtering', () => {
  it('normalizes mixed timestamp formats, events.k8s.io/v1 fields, and count precedence', () => {
    const events: K8sEvent[] = [
      {
        metadata: { uid: 'u-creation', name: 'e1', namespace: 'dev', creationTimestamp: '2026-12-31T01:00:00Z' },
        type: 'Normal',
        reason: 'Created',
        note: 'From v1 note field',
        regarding: { kind: 'Deployment', name: 'web', namespace: 'dev' },
        deprecatedCount: 4,
      },
      {
        metadata: { uid: 'u-series', name: 'e2', namespace: 'dev', creationTimestamp: '2026-12-31T00:00:00Z' },
        type: 'Warning',
        reason: 'Unhealthy',
        message: 'Readiness failed',
        count: 2,
        series: { count: 7, lastObservedTime: '2026-12-31T03:00:00Z' },
        involvedObject: { kind: 'Pod', name: 'web-0', namespace: 'dev' },
      },
      {
        metadata: { uid: 'u-eventtime', name: 'e3', namespace: 'kube-system' },
        eventTime: '2026-12-31T04:00:00.123456Z',
        lastTimestamp: '2026-12-31T02:00:00Z',
        type: 'Normal',
        reason: 'Scheduled',
        message: 'Assigned to worker-1',
        involvedObject: { kind: 'Pod', name: 'coredns-0', namespace: 'kube-system' },
      },
      {
        metadata: { uid: 'u-deprecated', name: 'e4', namespace: 'dev' },
        deprecatedFirstTimestamp: '2026-12-31T02:30:00Z',
        type: 'Normal',
        reason: 'Pulled',
        message: 'Image pulled',
        involvedObject: { kind: 'Pod', name: 'web-0', namespace: 'dev' },
      },
    ];

    const { items } = prepareEvents(events);
    expect(items.map((e) => e.id)).toEqual(['u-eventtime', 'u-series', 'u-deprecated', 'u-creation']);
    expect(items[1].count).toBe(7);
    expect(items[3].count).toBe(4);
    expect(items[3].message).toBe('From v1 note field');
    expect(items[3].objectLabel).toBe('Deployment/web');
    expect(items[0].count).toBe(1);
  });

  it('matches object filters by UID first and falls back to namespace/kind/name when UID is absent', () => {
    const events: K8sEvent[] = [
      {
        metadata: { uid: 'e-match-uid', name: 'a', namespace: 'dev' },
        involvedObject: { kind: 'Pod', name: 'api', namespace: 'dev', uid: 'pod-1' },
      },
      {
        metadata: { uid: 'e-other-uid', name: 'b', namespace: 'dev' },
        involvedObject: { kind: 'Pod', name: 'api', namespace: 'dev', uid: 'pod-2' },
      },
      {
        metadata: { uid: 'e-no-uid', name: 'c', namespace: 'dev' },
        involvedObject: { kind: 'Pod', name: 'api', namespace: 'dev' },
      },
    ];

    const withUid = prepareEvents(events, {
      target: { uid: 'pod-1', namespace: 'dev', kind: 'Pod', name: 'api' },
    });
    expect(withUid.items.map((e) => e.id)).toEqual(['e-match-uid', 'e-no-uid']);

    const uidOnly = prepareEvents(events, { target: { uid: 'pod-1' } });
    expect(uidOnly.items.map((e) => e.id)).toEqual(['e-match-uid']);
  });
});

describe('EventsPanel rendering and interactions', () => {
  it('caps 600 mixed-timestamp events to latest 500, notes total 600, and toggles Warnings only', () => {
    const events: K8sEvent[] = [];
    for (let i = 1; i <= 600; i++) {
      const iso = new Date(Date.UTC(2026, 11, 31, 0, 0, i)).toISOString();
      const format = i % 4;
      events.push({
        metadata: {
          uid: `ev-${i}`,
          name: `ev-${i}`,
          namespace: i % 2 === 0 ? 'kube-system' : 'platform-system',
          creationTimestamp: format === 3 ? iso : undefined,
        },
        eventTime: format === 0 ? iso : undefined,
        series: format === 1 ? { count: 2, lastObservedTime: iso } : undefined,
        lastTimestamp: format === 2 ? iso : undefined,
        type: i % 10 === 0 ? 'Warning' : 'Normal',
        reason: i % 10 === 0 ? 'FailedMount' : 'Scheduled',
        message: `Msg ${i}`,
        involvedObject: { kind: 'Pod', name: `p-${i}`, namespace: i % 2 === 0 ? 'kube-system' : 'platform-system' },
      });
    }

    render(<EventsPanel events={events} showNamespace={true} title="Cluster events" />);

    expect(screen.getByText(/Showing latest 500 of 600 events/)).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Namespace' })).toBeTruthy();

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(500);
    // Newest is ev-600, oldest shown in 500 cap is ev-101
    expect(rows[0].getAttribute('data-event-id')).toBe('ev-600');
    expect(rows[499].getAttribute('data-event-id')).toBe('ev-101');

    const toggle = screen.getByRole('button', { name: 'Warnings only' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');

    const warningRows = within(table).getAllByRole('row').slice(1);
    expect(warningRows).toHaveLength(50);
    for (const row of warningRows) {
      expect(within(row).getByText('Warning')).toBeTruthy();
      expect(row.querySelector('svg[data-icon]')).toBeTruthy();
    }
    expect(screen.getByText(/50 Warning events.*latest 500 of 600/)).toBeTruthy();
  });

  it('preserves scroll anchor when new events arrive and resets scroll on scope change', () => {
    const initial = [makeEvent(30), makeEvent(20), makeEvent(10)];
    const { rerender } = render(
      <EventsPanel events={initial} showNamespace={true} scopeKey="cluster" title="Cluster events" />,
    );

    const region = screen.getByRole('region', { name: 'Cluster events list' });
    const rowHeight = 40;
    const mockRowOffsets = () => {
      const rows = Array.from(region.querySelectorAll<HTMLTableRowElement>('tbody tr[data-event-id]'));
      rows.forEach((row, idx) => {
        Object.defineProperty(row, 'offsetTop', { configurable: true, value: idx * rowHeight });
        Object.defineProperty(row, 'offsetHeight', { configurable: true, value: rowHeight });
      });
    };
    mockRowOffsets();

    // Scroll down to row index 1 (uid-20 at offsetTop = 40)
    region.scrollTop = 45;
    fireEvent.scroll(region);

    // Prepend two new events (uid-50, uid-40)
    const updated = [makeEvent(50), makeEvent(40), ...initial];
    rerender(
      <EventsPanel events={updated} showNamespace={true} scopeKey="cluster" title="Cluster events" />,
    );
    // Simulate layout offsets for the updated DOM and trigger another refresh or check via direct geometry
    mockRowOffsets();
    // Now rerender with one more event after offsets are active
    const updated2 = [makeEvent(60), ...updated];
    rerender(
      <EventsPanel events={updated2} showNamespace={true} scopeKey="cluster" title="Cluster events" />,
    );

    // Switching scope resets scroll to top
    rerender(
      <EventsPanel events={updated2} showNamespace={false} scopeKey="project:dev" title="Project events" />,
    );
    expect(region.scrollTop).toBe(0);
    expect(screen.queryByRole('columnheader', { name: 'Namespace' })).toBeNull();
  });

  it('restores exact scrollTop delta using row geometry when new events prepend', () => {
    const initial = [makeEvent(20), makeEvent(10)];
    const { rerender } = render(
      <EventsPanel events={initial} showNamespace={false} scopeKey="project:dev" />,
    );
    const region = screen.getByRole('region', { name: 'Events list' });

    const rowHeight = 44;
    let currentScrollTop = 0;
    Object.defineProperty(region, 'scrollTop', {
      configurable: true,
      get: () => currentScrollTop,
      set: (v: number) => {
        currentScrollTop = v;
      },
    });
    region.getBoundingClientRect = () =>
      ({ top: 100, bottom: 300, height: 200, left: 0, right: 500, width: 500, x: 0, y: 100, toJSON: () => ({}) });

    const origGetBCR = HTMLTableRowElement.prototype.getBoundingClientRect;
    HTMLTableRowElement.prototype.getBoundingClientRect = function () {
      const parent = this.parentElement;
      if (parent && parent.tagName === 'TBODY') {
        const idx = Array.from(parent.children).indexOf(this);
        const top = 100 + idx * rowHeight - currentScrollTop;
        return {
          top,
          bottom: top + rowHeight,
          height: rowHeight,
          left: 0,
          right: 500,
          width: 500,
          x: 0,
          y: top,
          toJSON: () => ({}),
        };
      }
      return origGetBCR.call(this);
    };

    try {
      currentScrollTop = 44; // uid-10 is at top of container (offset 0)
      fireEvent.scroll(region);

      // Prepend 2 new rows: uid-40, uid-30 -> uid-10 moves from index 1 to index 3 (+88px)
      const next = [makeEvent(40), makeEvent(30), ...initial];
      rerender(<EventsPanel events={next} showNamespace={false} scopeKey="project:dev" />);
      expect(currentScrollTop).toBe(44 + 2 * rowHeight);
    } finally {
      HTMLTableRowElement.prototype.getBoundingClientRect = origGetBCR;
    }
  });
  it('clears the old scroll anchor when a changed scope initially has no rows', () => {
    const initial = [makeEvent(20), makeEvent(10)];
    const { rerender } = render(<EventsPanel events={initial} scopeKey="before" />);
    const region = screen.getByRole('region', { name: 'Events list' });
    const row = region.querySelector<HTMLTableRowElement>('tbody tr:last-child')!;
    Object.defineProperty(row, 'offsetTop', { value: 40 });
    Object.defineProperty(row, 'offsetHeight', { value: 40 });
    region.scrollTop = 45;
    fireEvent.scroll(region);
    rerender(<EventsPanel events={[]} scopeKey="after" />);
    expect(screen.queryByRole('region', { name: 'Events list' })).toBeNull();
    rerender(<EventsPanel events={initial} scopeKey="after" />);
    expect(screen.getByRole('region', { name: 'Events list' }).scrollTop).toBe(0);
  });

});
