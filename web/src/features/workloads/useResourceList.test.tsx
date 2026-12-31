// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { subscribe } from '../../api/watch';
import { deployments } from './data';
import { applyWatchEvents, useResourceList } from './useResourceList';

vi.mock('../../api/watch', () => ({ subscribe: vi.fn(() => () => {}) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers(); });

const item = (namespace: string, uid = namespace, replicas = 1) => ({ metadata: { name: 'same', namespace, uid }, spec: { replicas } });

it('keeps same-name objects distinct and ignores a stale deletion for an older UID', () => {
  expect(applyWatchEvents([item('a'), item('b')], [
    { type: 'MODIFIED', object: item('a', 'a', 2) },
    { type: 'ADDED', object: item('c') },
    { type: 'DELETED', object: item('b', 'old') },
    { type: 'DELETED', object: item('c') }
  ])).toEqual([item('a', 'a', 2), item('b')]);
});

it('applies watch batches without fetching on namespace filter changes, and relists after expiration', async () => {
  let version = 0;
  const fetch = vi.fn(async () => Response.json({ metadata: { resourceVersion: String(++version) }, items: [item('a'), item('b')] }));
  vi.stubGlobal('fetch', fetch);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result, rerender } = renderHook(
    ({ namespace }: { namespace?: string }) => useResourceList(deployments, { kind: 'cluster', namespace }),
    { wrapper, initialProps: {} as { namespace?: string } }
  );
  await waitFor(() => expect(result.current.items).toHaveLength(2));
  const subscription = vi.mocked(subscribe).mock.calls[0][0];
  act(() => {
    subscription.event({ type: 'MODIFIED', object: item('a', 'a', 2) });
    subscription.event({ type: 'DELETED', object: item('b') });
    subscription.event({ type: 'ADDED', object: item('c') });
  });
  await waitFor(() => expect(result.current.items).toEqual([item('a', 'a', 2), item('c')]));
  rerender({ namespace: 'c' });
  expect(result.current.items).toEqual([item('c')]);
  expect(fetch).toHaveBeenCalledOnce();
  await act(async () => { expect(await subscription.relist()).toBe('2'); });
  expect(fetch).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(result.current.items).toEqual([]));
});

it('keeps the list on a watch denial and polls again after thirty seconds', async () => {
  vi.useFakeTimers();
  let version = 0;
  const fetch = vi.fn(async () => Response.json({ metadata: { resourceVersion: String(++version) }, items: [item('a', 'a', version)] }));
  vi.stubGlobal('fetch', fetch);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useResourceList(deployments, { kind: 'project', namespace: 'a' }), { wrapper });
  await act(async () => { await vi.advanceTimersByTimeAsync(5); });
  expect(result.current.items).toEqual([item('a')]);
  act(() => vi.mocked(subscribe).mock.calls[0][0].error('Watch denied'));
  expect(result.current.error).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_005); });
  expect(result.current.items).toEqual([item('a', 'a', 2)]);
  expect(subscribe).toHaveBeenCalledOnce();
});
