import { createContext, useContext, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../api/client';
import { collection, prefix, type Resource } from '../../api/discovery';
import { subscribe } from '../../api/watch';
import { objectKey, type WorkloadObject, type WorkloadScope } from './data';

export const WorkloadListContext = createContext<{
  forbidden: () => void;
  recordNamespaces: (items: WorkloadObject[]) => void;
} | null>(null);
interface List<T> { metadata?: { resourceVersion?: string }; items?: T[] }
export interface ResourceList<T> {
  items: T[];
  allItems: T[];
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<unknown>;
}
type WatchEvent<T> = { type: 'ADDED' | 'MODIFIED' | 'DELETED'; object: T };

export function applyWatchEvents<T extends WorkloadObject>(items: T[], events: WatchEvent<T>[]) {
  const byKey = new Map(items.map(item => [objectKey(item), item]));
  for (const { type, object } of events) {
    const key = objectKey(object);
    if (type === 'DELETED') {
      const present = byKey.get(key);
      if (!object.metadata.uid || present?.metadata.uid === object.metadata.uid) byKey.delete(key);
    } else byKey.set(key, object);
  }
  return [...byKey.values()];
}

export function useResourceList<T extends WorkloadObject>(r: Resource, scope: WorkloadScope, options?: {
  enabled?: boolean; accept?: string; watch?: boolean
}): ResourceList<T> {
  const global = scope.kind === 'cluster';
  const path = r.namespaced && global ? prefix(r) + '/' + r.name : collection(r, scope.namespace || (r.namespaced ? 'default' : ''));
  const accept = options?.accept;
  const enabled = options?.enabled !== false && (!r.namespaced || global || !!scope.namespace);
  const rejectedWatch = useRef<string | undefined>(undefined);
  const watch = options?.watch !== false && r.verbs.includes('watch');
  const client = useQueryClient();
  const handlers = useContext(WorkloadListContext);
  const q = useQuery({
    queryKey: ['workloads-list', path, accept],
    enabled,
    queryFn: ({ signal }): Promise<List<T>> => api(path, 'GET', undefined, accept ? { Accept: accept } : {}, signal),
    refetchInterval: enabled ? 30_000 : false,
    staleTime: 30_000
  });
  const { data, dataUpdatedAt, error, refetch } = q;
  const version = data?.metadata?.resourceVersion;
  const denial = error instanceof ApiError && error.status === 403;
  const reportForbidden = handlers?.forbidden;
  const recordNamespaces = handlers?.recordNamespaces;
  useEffect(() => {
    if (enabled && global && denial) reportForbidden?.();
  }, [denial, enabled, global, reportForbidden]);
  useEffect(() => {
    if (enabled && global && !denial && data?.items) recordNamespaces?.(data.items);
  }, [data, denial, enabled, global, recordNamespaces]);
  useEffect(() => {
    if (!enabled || !watch || !version || denial || rejectedWatch.current === path) return;
    const key = ['workloads-list', path, accept];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: WatchEvent<T>[] = [];
    const clear = () => { clearTimeout(timer); timer = undefined; pending = []; };
    const stop = subscribe({
      path, version,
      relist: async () => {
        clear();
        const result = await refetch({ throwOnError: true });
        return result.data?.metadata?.resourceVersion ?? '';
      },
      error() {
        rejectedWatch.current = path;
        clear(); // The periodic refetch keeps the last successful list live without the rejected watch.
      },
      event: event => {
        if (!['ADDED', 'MODIFIED', 'DELETED'].includes(event.type) || !event.object?.metadata?.name) return;
        pending.push(event);
        timer ??= setTimeout(() => {
          const batch = pending;
          clear();
          if (client.getQueryState(key)?.dataUpdatedAt !== dataUpdatedAt) return;
          client.setQueryData<List<T>>(key, old => old && { ...old, items: applyWatchEvents(old.items ?? [], batch) }, { updatedAt: dataUpdatedAt });
        }, 250);
      }
    });
    return () => { clear(); stop(); };
  }, [path, accept, version, dataUpdatedAt, enabled, watch, denial, client, refetch]);
  const allItems = enabled && !denial ? data?.items ?? [] : [];
  return {
    items: r.namespaced && global && scope.namespace ? allItems.filter(item => item.metadata.namespace === scope.namespace) : allItems,
    allItems, error, isLoading: q.isLoading, refetch
  };
}
