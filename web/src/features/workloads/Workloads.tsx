import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, segment } from '../../api/client';
import { providerQueryKey, useMetricsProvider, type PodMetricsSnapshot } from '../../api/metrics';
import { EventsPanel, type EventsPanelProps } from '../../components/EventsPanel';
import { Icon } from '../../components/Icon';
import { TableScroll } from '../../components/TableScroll';
import { reviewAccess, useWorkloadAccess, type Access } from '../../rbac/Can';
import { fetchClusterEvents, fetchProjectEvents } from '../overview/data';
import { DeploymentsTab } from './DeploymentsTab';
import { PodsTab } from './PodsTab';
import { AutoscalingTab } from './AutoscalingTab';
import { VolumeClaimsTab, VolumesTab } from './StorageTabs';
import { ConfigMapsTab } from './ConfigMapsTab';
import { SecretsTab } from './SecretsTab';
import { WorkloadListContext, type ResourceList } from './useResourceList';
import type { WorkloadObject, WorkloadScope, WorkloadTab, WorkloadTabProps } from './data';
import './workloads.css';

const listVolumes: Access = { group: '', resource: 'persistentvolumes', verb: 'list' };
const readVolumes: Access = { ...listVolumes, verb: 'get' };
const tabs: WorkloadTab[] = [
  { id: 'deployments', label: 'Deployments', Component: DeploymentsTab },
  { id: 'pods', label: 'Pods', Component: PodsTab },
  { id: 'autoscaling', label: 'Autoscaling', Component: AutoscalingTab },
  { id: 'volume-claims', label: 'Volume Claims', Component: VolumeClaimsTab, params: 2 },
  { id: 'volumes', label: 'Volumes', Component: VolumesTab, params: 1, clusterScoped: true, access: () => listVolumes },
  { id: 'configmaps', label: 'ConfigMaps', Component: ConfigMapsTab },
  { id: 'secrets', label: 'Secrets', Component: SecretsTab, access: scope => ({
    group: '', resource: 'secrets', verb: 'list', ...(scope.kind === 'project' ? { namespace: scope.namespace } : {})
  }) }
];
const scopeKey = ['workloads', 'cluster-access'];
const unusedAccess = { group: '', resource: 'pods', verb: 'list' };
type WorkloadView = {
  now: number;
  metrics?: PodMetricsSnapshot;
  events: EventsPanelProps;
  admin: boolean;
  volumesReadable: boolean;
  namespaceState: 'loading' | 'complete' | 'partial';
  /** Text of the Deployments filter in the toolbar. */
  search: string;
};
const ViewContext = createContext<WorkloadView>({
  now: 0, events: { events: [] }, admin: false, volumesReadable: false, namespaceState: 'loading', search: ''
});

export function useWorkloadView() { return useContext(ViewContext); }
export const accessKey = ['workloads', 'access'];
/** Unlike a plain boolean, this separates a confirmed denial from a review that is pending or failed. */
export function useAccessReview(access: Access | undefined) {
  const review = useQuery({
    queryKey: [...accessKey, access], enabled: !!access, staleTime: 30_000,
    refetchInterval: q => q.state.error ? 5_000 : 30_000,
    queryFn: async ({ signal }) => (await reviewAccess(access!, signal)).status?.allowed === true
  });
  const known = !!access && !review.isError;
  return { allowed: known && review.data === true, denied: known && review.data === false, error: !!access && review.isError };
}

function tabPath(id: string) { return id === 'deployments' ? '/workloads' : '/workloads/' + id; }

function parsePath(pathname: string) {
  const [id = 'deployments', ...rest] = pathname.replace(/\/$/, '').split('/').slice(2);
  const tab = tabs.find(tab => tab.id === id);
  if (!tab || id === 'deployments' && pathname.startsWith('/workloads/deployments')) return;
  if (rest.length && rest.length !== tab.params) return;
  try {
    const params = rest.map(decodeURIComponent);
    params.forEach(segment);
    return { tab, params };
  } catch { return; }
}

function TabItem({ tab, active, props, admin, body }: {
  tab: WorkloadTab; active: boolean; props: WorkloadTabProps; admin: boolean; body?: boolean;
}) {
  const scope = tab.clusterScoped ? { kind: 'cluster' } as const : props.scope;
  const outOfView = !!tab.clusterScoped && !admin;
  const review = useAccessReview(outOfView ? undefined : tab.access?.(scope));
  const visible = !outOfView && (!tab.access || review.allowed);
  if (!body) return visible ? <Link to={tabPath(tab.id)} activeOptions={{ exact: true }}
    aria-current={active ? 'page' : undefined}>{tab.label}</Link> : null;
  if (visible) return <tab.Component {...props} scope={scope} />;
  if (outOfView || review.denied) return <section>Access denied</section>;
  return <section>{review.error ? <p role="alert">{tab.label} permissions could not be checked. Retrying…</p>
    : <p role="status">Checking {tab.label} permissions…</p>}</section>;
}

export function Workloads({ namespace, projects, pathname }: { namespace?: string; projects: string[]; pathname: string }) {
  const client = useQueryClient();
  const permission = useQuery({
    queryKey: scopeKey,
    queryFn: async ({ signal }) => (await reviewAccess(unusedAccess, signal)).status?.allowed === true,
    retry: false,
    refetchInterval: q => q.state.error ? 5_000 : 30_000,
    refetchIntervalInBackground: true
  });
  const admin = permission.data === true && !permission.isError;
  const [projectView, setProjectView] = useState(false);
  const [filter, setFilter] = useState('');
  const [rechecking, setRechecking] = useState(false);
  // The scoped view remounts on a scope change. Its controls are drawn next to Scope, which must keep focus.
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  const { refetch } = permission;
  const forbidden = useCallback(() => {
    setRechecking(true);
    void refetch({ cancelRefetch: false }).finally(() => setRechecking(false));
  }, [refetch]);
  useEffect(() => {
    if (permission.data !== false) return;
    client.removeQueries({ predicate: q => q.queryKey[0] === 'workloads-list'
      && typeof q.queryKey[1] === 'string' && !q.queryKey[1].includes('/namespaces/') });
    client.removeQueries({ queryKey: ['workloads', 'cluster'] });
  }, [permission.data, client]);
  if (permission.isError) return <section><p role="alert">Workloads permissions could not be checked. Retrying…</p>
    <button onClick={() => void refetch()}>Retry</button></section>;
  if (permission.data === undefined) return <section><p role="status">Checking Workloads permissions…</p></section>;
  const project = !admin || projectView && !!namespace;
  if (project && !namespace) return <section>No project is available for Workloads.</section>;

  const scope: WorkloadScope = project ? { kind: 'project', namespace: namespace! } : { kind: 'cluster', namespace: filter || undefined };
  return <div className="workloads">
    <section className="workload-toolbar" aria-label="Workload filters">
      {admin ? <div className="pill-field"><label htmlFor="workloads-scope">Scope</label>
        <select id="workloads-scope" value={project ? 'project' : 'cluster'} onChange={e => setProjectView(e.target.value === 'project')}>
          <option value="cluster">All namespaces</option>
          <option value="project" disabled={!namespace}>Project{namespace ? ': ' + namespace : ''}</option>
        </select></div> : <p>Project: {namespace}</p>}
      <div className="workload-toolbar-scoped" hidden={rechecking} ref={setToolbar} />
    </section>
    {rechecking && <p role="status">Checking Workloads permissions…</p>}
    <div hidden={rechecking}>
      <ScopedWorkloads key={project ? 'project:' + namespace : 'cluster'} {...{ scope, projects, pathname, forbidden, filter, setFilter, admin, toolbar }} />
    </div>
  </div>;
}

function ScopedWorkloads({ scope, projects, pathname, forbidden, filter, setFilter, admin, toolbar }: {
  scope: WorkloadScope; projects: string[]; pathname: string; forbidden: () => void;
  filter: string; setFilter: (value: string) => void; admin: boolean; toolbar: HTMLElement | null;
}) {
  const cluster = scope.kind === 'cluster';
  const [search, setSearch] = useState('');
  const [observed, setObserved] = useState<string[]>([]);
  const recordNamespaces = useCallback((items: WorkloadObject[]) => {
    const names = items.flatMap(item => item.metadata.namespace ? [item.metadata.namespace] : []);
    setObserved(old => {
      const merged = [...new Set([...old, ...names])];
      return merged.length === old.length ? old : merged;
    });
  }, []);
  const handlers = useMemo(() => ({ forbidden, recordNamespaces }), [forbidden, recordNamespaces]);
  const namespaceList = useQuery({
    queryKey: ['workloads', 'cluster', 'namespaces'], enabled: cluster,
    queryFn: async ({ signal }) => (await api('/api/v1/namespaces', 'GET', undefined, {}, signal)).items as WorkloadObject[],
    refetchInterval: 30_000
  });
  const namespaces = namespaceList.data && !namespaceList.isError
    ? [...new Set(namespaceList.data.map(item => item.metadata.name))].sort()
    : [...new Set([...projects, ...observed, ...(filter ? [filter] : [])])].sort();
  const project = cluster ? undefined : scope.namespace;
  const queryScope = cluster ? ['workloads', 'cluster'] : ['workloads', 'project', project];
  const provider = useMetricsProvider();
  const metrics = useQuery({
    queryKey: [...queryScope, 'metrics', providerQueryKey(provider)],
    queryFn: ({ signal }) => provider.getPodMetrics(project, signal),
    refetchInterval: 30_000
  });
  const events = useQuery({
    queryKey: [...queryScope, 'events'],
    queryFn: ({ signal }) => project ? fetchProjectEvents(project, signal) : fetchClusterEvents(signal),
    refetchInterval: 20_000, refetchIntervalInBackground: true
  });
  const eventsDenied = cluster && events.error instanceof ApiError && events.error.status === 403;
  useEffect(() => { if (eventsDenied) forbidden(); }, [eventsDenied, forbidden]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const eventProps: EventsPanelProps = {
    events: eventsDenied ? [] : events.data ?? [], loading: events.isLoading,
    error: events.error?.message, showNamespace: cluster, namespace: scope.namespace,
    scopeKey: JSON.stringify(queryScope)
  };
  const route = parsePath(pathname);
  const active = route?.tab;
  const props = { scope, namespaces, params: route?.params ?? [] };
  const volumesListed = useAccessReview(admin ? listVolumes : undefined).allowed;
  const volumesRead = useWorkloadAccess(readVolumes, true, admin);
  const namespaceState = namespaceList.isError ? 'partial' : namespaceList.data ? 'complete' : 'loading';
  const metricsMessage = metrics.error?.message || (metrics.data?.available === false ? metrics.data.reason || 'Pod metrics are unavailable.' : '');
  return <WorkloadListContext.Provider value={handlers}>
    <ViewContext.Provider value={{
      now, metrics: metrics.data?.available && !metrics.isError ? metrics.data : undefined, events: eventProps,
      admin, volumesReadable: volumesListed && volumesRead, namespaceState, search
    }}>
      {toolbar && createPortal(<>
        {cluster && <div className="pill-field"><label htmlFor="workloads-namespace">Namespace</label>
          <select id="workloads-namespace" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="">All namespaces</option>
            {namespaces.map(name => <option key={name}>{name}</option>)}
          </select></div>}
        {active?.id === 'deployments' && <div className="search-field"><Icon name="search" size={16} />
          <input type="search" aria-label="Filter deployments or images" placeholder="Filter deployments or images…"
            value={search} onChange={e => setSearch(e.target.value)} /></div>}
        <nav className="workload-tabs" aria-label="Workload types">{tabs.map(tab => <TabItem key={tab.id} tab={tab} active={tab === active} props={props} admin={admin} />)}</nav>
      </>, toolbar)}
      {metricsMessage && <p role="status">Usage unavailable. {metricsMessage}</p>}
      {active ? <TabItem key={active.id} tab={active} active props={props} admin={admin} body />
        : <section>Unknown workload tab.</section>}
      <EventsPanel title="Workload events" {...eventProps} />
    </ViewContext.Provider>
  </WorkloadListContext.Provider>;
}

export function WorkloadTable({ label, headers, list, children }: {
  label: string; headers: string[]; list?: Pick<ResourceList<WorkloadObject>, 'isLoading' | 'error'>; children: React.ReactNode;
}) {
  return <>
    {list?.error && <p role="alert">Could not refresh {label.toLowerCase()}. {list.error.message}</p>}
    {list?.isLoading ? <p role="status">Loading {label.toLowerCase()}…</p>
      : <TableScroll label={label + ' table'}><table className="workload-table">
        <thead><tr>{headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table></TableScroll>}
  </>;
}
