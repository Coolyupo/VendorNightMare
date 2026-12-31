import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../api/client';
import { providerQueryKey, useMetricsProvider, type PodMetricsSnapshot } from '../../api/metrics';
import { EventsPanel, type EventsPanelProps } from '../../components/EventsPanel';
import { TableScroll } from '../../components/TableScroll';
import { reviewAccess, useWorkloadAccess } from '../../rbac/Can';
import { fetchClusterEvents, fetchProjectEvents } from '../overview/data';
import { DeploymentsTab } from './DeploymentsTab';
import { PodsTab } from './PodsTab';
import { AutoscalingTab } from './AutoscalingTab';
import { WorkloadListContext, type ResourceList } from './useResourceList';
import type { WorkloadObject, WorkloadScope, WorkloadTab, WorkloadTabProps } from './data';
import './workloads.css';

const tabs: WorkloadTab[] = [
  { id: 'deployments', label: 'Deployments', Component: DeploymentsTab },
  { id: 'pods', label: 'Pods', Component: PodsTab },
  { id: 'autoscaling', label: 'Autoscaling', Component: AutoscalingTab }
];
const scopeKey = ['workloads', 'cluster-access'];
const unusedAccess = { group: '', resource: 'pods', verb: 'list' };
type WorkloadView = { now: number; metrics?: PodMetricsSnapshot; events: EventsPanelProps };
const ViewContext = createContext<WorkloadView>({ now: 0, events: { events: [] } });

export function useWorkloadView() { return useContext(ViewContext); }
function tabPath(id: string) { return id === 'deployments' ? '/workloads' : '/workloads/' + id; }

function TabItem({ tab, active, props, body }: { tab: WorkloadTab; active: boolean; props: WorkloadTabProps; body?: boolean }) {
  const scope = tab.clusterScoped ? { kind: 'cluster' } as const : props.scope;
  const permission = useWorkloadAccess(tab.access?.(scope) ?? unusedAccess, scope.kind === 'cluster', !!tab.access);
  const visible = !tab.access || permission;
  if (!body) return visible ? <Link to={tabPath(tab.id)} activeOptions={{ exact: true }}
    aria-current={active ? 'page' : undefined}>{tab.label}</Link> : null;
  return visible ? <tab.Component {...props} scope={scope} /> : <section>Access denied</section>;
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
    {admin ? <div className="field"><label htmlFor="workloads-scope">Scope</label>
      <select id="workloads-scope" value={project ? 'project' : 'cluster'} onChange={e => setProjectView(e.target.value === 'project')}>
        <option value="cluster">All namespaces</option>
        <option value="project" disabled={!namespace}>Project{namespace ? ': ' + namespace : ''}</option>
      </select></div> : <p>Project: {namespace}</p>}
    {rechecking && <p role="status">Checking Workloads permissions…</p>}
    <div hidden={rechecking}>
      <ScopedWorkloads key={project ? 'project:' + namespace : 'cluster'} {...{ scope, projects, pathname, forbidden, filter, setFilter }} />
    </div>
  </div>;
}

function ScopedWorkloads({ scope, projects, pathname, forbidden, filter, setFilter }: {
  scope: WorkloadScope; projects: string[]; pathname: string; forbidden: () => void;
  filter: string; setFilter: (value: string) => void;
}) {
  const cluster = scope.kind === 'cluster';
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
  const actualPath = pathname.replace(/\/$/, '');
  const active = tabs.find(tab => tabPath(tab.id) === actualPath);
  const props = { scope, namespaces };
  const metricsMessage = metrics.error?.message || (metrics.data?.available === false ? metrics.data.reason || 'Pod metrics are unavailable.' : '');
  return <WorkloadListContext.Provider value={handlers}>
    <ViewContext.Provider value={{ now, metrics: metrics.data?.available && !metrics.isError ? metrics.data : undefined, events: eventProps }}>
      {cluster && <div className="field"><label htmlFor="workloads-namespace">Namespace</label>
        <select id="workloads-namespace" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All namespaces</option>
          {namespaces.map(name => <option key={name}>{name}</option>)}
        </select></div>}
      <nav className="workload-tabs" aria-label="Workload types">{tabs.map(tab => <TabItem key={tab.id} tab={tab} active={tab === active} props={props} />)}</nav>
      {metricsMessage && <p role="status">Usage unavailable. {metricsMessage}</p>}
      {active ? <TabItem key={active.id} tab={active} active props={props} body />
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
