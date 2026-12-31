import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../api/client';
import { useMetricsProvider, type MetricsProvider } from '../../api/metrics';
import { formatCpu, formatMemory, formatPercent } from '../../api/quantity';
import { EventsPanel } from '../../components/EventsPanel';
import { TableScroll } from '../../components/TableScroll';
import {
  CORE_NAMESPACES,
  checkNodeListAccess,
  computeClusterCapacity,
  computeClusterHealth,
  computeCoreServices,
  computeProjectSummary,
  fetchAllPods,
  fetchClusterEvents,
  fetchClusterVersion,
  fetchCoreWorkloads,
  fetchNodes,
  fetchProjectDeployments,
  fetchProjectEvents,
  fetchProjectPods,
  fetchProjectQuotas,
  isNodeReady,
  type ClusterHealthStatus,
  type CoreServiceStatus,
} from './data';
import './overview.css';

const POLL_INTERVAL_MS = 30_000;

const providerKeys = new WeakMap<MetricsProvider, number>();
let nextProviderSeq = 1;

function providerQueryKey(provider: MetricsProvider): string {
  let seq = providerKeys.get(provider);
  if (!seq) {
    seq = nextProviderSeq++;
    providerKeys.set(provider, seq);
  }
  return `${provider.id}:${seq}`;
}

function formatUpdatedTime(ts: number): string {
  const date = new Date(ts);
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}Z`;
}

function statusBadgeClass(status: ClusterHealthStatus | CoreServiceStatus): string {
  switch (status) {
    case 'Healthy':
      return 'status-badge status-healthy';
    case 'Degraded':
      return 'status-badge status-degraded';
    case 'Down':
      return 'status-badge status-down';
    case 'Scaled to zero':
      return 'status-badge status-neutral';
    case 'Unknown':
      return 'status-badge status-unknown';
  }
}

export interface OverviewProps {
  namespace?: string;
  username?: string;
  metricsProvider?: MetricsProvider;
}

export function Overview({ namespace, username = '', metricsProvider }: OverviewProps) {
  const provider = useMetricsProvider(metricsProvider);
  const accessQuery = useQuery({
    queryKey: ['overview', 'node-access', username],
    queryFn: ({ signal }) => checkNodeListAccess(signal),
    refetchInterval: (query) => (query.state.status === 'error' ? POLL_INTERVAL_MS : false),
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
  });

  if (accessQuery.isPending) {
    return (
      <section aria-busy="true">
        <p>Checking overview permissions…</p>
      </section>
    );
  }

  if (accessQuery.isError) {
    return (
      <section role="alert">
        <p>Unable to verify cluster access permissions. Retrying automatically…</p>
      </section>
    );
  }

  if (accessQuery.data === true) {
    return (
      <ClusterOverview
        key={`cluster:${username}`}
        username={username}
        provider={provider}
        onAccessRevoked={() => {
          void accessQuery.refetch();
        }}
      />
    );
  }

  return (
    <ProjectOverview
      key={`project:${username}:${namespace ?? ''}`}
      namespace={namespace}
      username={username}
    />
  );
}

function ClusterOverview({
  username,
  provider,
  onAccessRevoked,
}: {
  username: string;
  provider: MetricsProvider;
  onAccessRevoked: () => void;
}) {
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const pKey = providerQueryKey(provider);

  const versionQuery = useQuery({
    queryKey: ['overview', 'cluster', username, 'version'],
    queryFn: ({ signal }) => fetchClusterVersion(signal),
    refetchOnWindowFocus: false,
  });

  const nodesQuery = useQuery({
    queryKey: ['overview', 'cluster', username, 'nodes'],
    queryFn: ({ signal }) => fetchNodes(signal),
    refetchOnWindowFocus: false,
  });

  const podsQuery = useQuery({
    queryKey: ['overview', 'cluster', username, 'pods'],
    queryFn: ({ signal }) => fetchAllPods(signal),
    refetchOnWindowFocus: false,
  });

  const coreWorkloadsQuery = useQuery({
    queryKey: ['overview', 'cluster', username, 'core-workloads'],
    queryFn: ({ signal }) => fetchCoreWorkloads(signal),
    refetchOnWindowFocus: false,
  });

  const eventsQuery = useQuery({
    queryKey: ['overview', 'cluster', username, 'events'],
    queryFn: ({ signal }) => fetchClusterEvents(signal),
    refetchOnWindowFocus: false,
  });

  const metricsQuery = useQuery({
    queryKey: ['overview', 'cluster', username, 'metrics', pKey],
    queryFn: ({ signal }) => provider.getPodMetrics(undefined, signal),
    refetchOnWindowFocus: false,
  });

  const nodesForbidden = nodesQuery.error instanceof ApiError && nodesQuery.error.status === 403;

  useEffect(() => {
    if (nodesForbidden) {
      onAccessRevoked();
    }
  }, [nodesForbidden, onAccessRevoked]);

  const refreshAll = () => {
    if (!versionQuery.isFetching) void versionQuery.refetch();
    if (!nodesQuery.isFetching) void nodesQuery.refetch();
    if (!podsQuery.isFetching) void podsQuery.refetch();
    if (!coreWorkloadsQuery.isFetching) void coreWorkloadsQuery.refetch();
    if (!eventsQuery.isFetching) void eventsQuery.refetch();
    if (!metricsQuery.isFetching) void metricsQuery.refetch();
  };

  const refreshRef = useRef(refreshAll);
  refreshRef.current = refreshAll;

  useEffect(() => {
    const timer = window.setInterval(() => {
      refreshRef.current();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  const requiredHealthy =
    nodesQuery.status === 'success' &&
    podsQuery.status === 'success' &&
    coreWorkloadsQuery.status === 'success' &&
    !nodesQuery.isError &&
    !podsQuery.isError &&
    !coreWorkloadsQuery.isError;

  const latestRequiredUpdate = requiredHealthy
    ? Math.max(
        nodesQuery.dataUpdatedAt,
        podsQuery.dataUpdatedAt,
        coreWorkloadsQuery.dataUpdatedAt,
        eventsQuery.status === 'success' && !eventsQuery.isError ? eventsQuery.dataUpdatedAt : 0,
      )
    : 0;

  useEffect(() => {
    if (latestRequiredUpdate > 0) {
      setLastUpdatedAt((prev) => (prev === null || latestRequiredUpdate > prev ? latestRequiredUpdate : prev));
    }
  }, [latestRequiredUpdate]);

  const nodes = nodesQuery.data;
  const pods = podsQuery.data;
  const coreWorkloads = coreWorkloadsQuery.data;

  const coreServices = useMemo(() => {
    if (!coreWorkloads) return null;
    return computeCoreServices(coreWorkloads, pods ?? []);
  }, [coreWorkloads, pods]);

  const healthStatus: ClusterHealthStatus = useMemo(() => {
    if (!nodes || !coreServices) return 'Unknown';
    return computeClusterHealth({
      nodes,
      coreServices,
      healthDataComplete: requiredHealthy,
    });
  }, [nodes, coreServices, requiredHealthy]);

  const capacity = useMemo(() => {
    if (!nodes || !pods) return null;
    const podMetrics = metricsQuery.data ?? {
      available: false,
      reason: metricsQuery.isPending ? 'Loading metrics…' : 'Metrics unavailable.',
      byPod: {},
    };
    return computeClusterCapacity(nodes, pods, podMetrics);
  }, [nodes, pods, metricsQuery.data, metricsQuery.isPending]);

  if (nodesForbidden) {
    return (
      <section aria-busy="true">
        <p>Re-verifying cluster access permissions…</p>
      </section>
    );
  }

  const readyNodeCount = nodes ? nodes.filter(isNodeReady).length : null;
  const anyRefreshing =
    versionQuery.isFetching ||
    nodesQuery.isFetching ||
    podsQuery.isFetching ||
    coreWorkloadsQuery.isFetching ||
    eventsQuery.isFetching ||
    metricsQuery.isFetching;

  const healthRefreshWarning =
    nodesQuery.isError || podsQuery.isError || coreWorkloadsQuery.isError
      ? 'Some cluster health data could not be refreshed. Cluster status is Unknown until all health checks succeed.'
      : null;

  return (
    <div className="overview-stack">
      <section aria-label="Cluster health summary">
        <header className="overview-section-header">
          <div>
            <h2>Cluster status</h2>
            <p className="overview-meta">
              {lastUpdatedAt ? (
                <>
                  Last updated{' '}
                  <time dateTime={new Date(lastUpdatedAt).toISOString()}>
                    {formatUpdatedTime(lastUpdatedAt)}
                  </time>
                </>
              ) : (
                'Last updated —'
              )}
              {anyRefreshing && lastUpdatedAt ? ' · Refreshing…' : ''}
            </p>
          </div>
          <button type="button" onClick={refreshAll} disabled={anyRefreshing}>
            Refresh
          </button>
        </header>

        {healthRefreshWarning && (
          <p role="alert" className="overview-alert">
            {healthRefreshWarning}
          </p>
        )}

        <div className="overview-cards">
          <article className="overview-card">
            <span className="overview-card-label">Overall health</span>
            <div className="overview-card-value">
              <span className={statusBadgeClass(healthStatus)}>{healthStatus}</span>
            </div>
          </article>
          <article className="overview-card">
            <span className="overview-card-label">Kubernetes version</span>
            <div className="overview-card-value">
              {versionQuery.data ?? (versionQuery.isPending ? 'Loading…' : '—')}
            </div>
          </article>
          <article className="overview-card">
            <span className="overview-card-label">Nodes ready</span>
            <div className="overview-card-value">
              {readyNodeCount !== null && nodes ? `${readyNodeCount} / ${nodes.length}` : '—'}
            </div>
          </article>
        </div>
      </section>

      <section aria-label="Core services">
        <h2>Core services</h2>
        {coreWorkloadsQuery.isError && (
          <p role="alert" className="overview-alert">
            Failed to load core services: {String(coreWorkloadsQuery.error)}
          </p>
        )}
        {!coreServices ? (
          <p className="overview-muted">
            {coreWorkloadsQuery.isPending ? 'Loading core services…' : 'Core services unavailable.'}
          </p>
        ) : (
          <div className="overview-core-grid">
            {CORE_NAMESPACES.map((ns) => {
              const list = coreServices[ns];
              return (
                <div key={ns} className="overview-core-group">
                  <h3>{ns}</h3>
                  {list.length === 0 ? (
                    <p className="overview-muted">No core workloads found in {ns}.</p>
                  ) : (
                    <TableScroll label={`${ns} core services`}>
                      <table>
                        <thead>
                          <tr>
                            <th scope="col">Service</th>
                            <th scope="col">Kind</th>
                            <th scope="col">Ready</th>
                            <th scope="col">Restarts</th>
                            <th scope="col">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {list.map((svc) => (
                            <tr key={svc.id}>
                              <td>{svc.name}</td>
                              <td>{svc.kind}</td>
                              <td className="overview-numeric">
                                {svc.ready}/{svc.desired}
                              </td>
                              <td className="overview-numeric">{svc.restarts}</td>
                              <td>
                                <span className={statusBadgeClass(svc.status)}>{svc.status}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </TableScroll>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section aria-label="Cluster capacity and Pod usage">
        <h2>Capacity and Pod usage</h2>
        {capacity && !capacity.metricsAvailable && !metricsQuery.isPending && (
          <p className="overview-note" role="note">
            Metrics unavailable: {capacity.metricsReason || 'Unable to reach metrics source.'} Showing
            allocatable capacity and requests; Pod usage values are shown as —.
          </p>
        )}
        {capacity && capacity.metricsAvailable && capacity.totals.partialUsage && (
          <p className="overview-note" role="note">
            Partial Pod usage coverage: metrics observed for {capacity.totals.observedPods} of{' '}
            {capacity.totals.activePods} active scheduled pods.
          </p>
        )}

        {!capacity ? (
          <p className="overview-muted">
            {nodesQuery.isPending || podsQuery.isPending
              ? 'Loading capacity…'
              : 'Capacity data is unavailable.'}
          </p>
        ) : (
          <>
            <div className="overview-cards" aria-label="Cluster capacity totals">
              <article className="overview-card">
                <span className="overview-card-label">CPU requested / allocatable</span>
                <div className="overview-card-value">
                  {formatCpu(capacity.totals.requestedCpuNanoCores)} /{' '}
                  {formatCpu(capacity.totals.allocatableCpuNanoCores)} (
                  {formatPercent(
                    capacity.totals.requestedCpuNanoCores,
                    capacity.totals.allocatableCpuNanoCores,
                  )}
                  )
                </div>
                <span className="overview-card-sub">
                  Pod usage: {formatCpu(capacity.totals.usageCpuNanoCores)}
                  {capacity.totals.partialUsage
                    ? ` (${capacity.totals.observedPods}/${capacity.totals.activePods} pods)`
                    : ''}
                </span>
              </article>

              <article className="overview-card">
                <span className="overview-card-label">Memory requested / allocatable</span>
                <div className="overview-card-value">
                  {formatMemory(capacity.totals.requestedMemoryBytes)} /{' '}
                  {formatMemory(capacity.totals.allocatableMemoryBytes)} (
                  {formatPercent(
                    capacity.totals.requestedMemoryBytes,
                    capacity.totals.allocatableMemoryBytes,
                  )}
                  )
                </div>
                <span className="overview-card-sub">
                  Pod usage: {formatMemory(capacity.totals.usageMemoryBytes)}
                  {capacity.totals.partialUsage
                    ? ` (${capacity.totals.observedPods}/${capacity.totals.activePods} pods)`
                    : ''}
                </span>
              </article>

              <article className="overview-card">
                <span className="overview-card-label">Active Pods / allocatable</span>
                <div className="overview-card-value">
                  {capacity.totals.activePods} / {capacity.totals.allocatablePods ?? '—'} (
                  {formatPercent(capacity.totals.activePods, capacity.totals.allocatablePods)})
                </div>
                <span className="overview-card-sub">Excludes Succeeded and Failed pods</span>
              </article>
            </div>

            {capacity.nodes.length === 0 ? (
              <p className="overview-muted">No nodes reported.</p>
            ) : (
              <TableScroll label="Per-node capacity and Pod usage">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Node</th>
                      <th scope="col">Status</th>
                      <th scope="col">CPU requested / allocatable</th>
                      <th scope="col">CPU Pod usage</th>
                      <th scope="col">Memory requested / allocatable</th>
                      <th scope="col">Memory Pod usage</th>
                      <th scope="col">Pods</th>
                    </tr>
                  </thead>
                  <tbody>
                    {capacity.nodes.map((node) => (
                      <tr key={node.name}>
                        <td>{node.name}</td>
                        <td>
                          <span
                            className={statusBadgeClass(node.ready ? 'Healthy' : 'Degraded')}
                          >
                            {node.ready ? 'Ready' : 'NotReady'}
                          </span>
                        </td>
                        <td className="overview-numeric">
                          {formatCpu(node.requestedCpuNanoCores)} /{' '}
                          {formatCpu(node.allocatableCpuNanoCores)} (
                          {formatPercent(node.requestedCpuNanoCores, node.allocatableCpuNanoCores)})
                        </td>
                        <td className="overview-numeric">
                          {formatCpu(node.usageCpuNanoCores)}
                          {node.partialUsage ? ` (${node.observedPods}/${node.activePods})` : ''}
                        </td>
                        <td className="overview-numeric">
                          {formatMemory(node.requestedMemoryBytes)} /{' '}
                          {formatMemory(node.allocatableMemoryBytes)} (
                          {formatPercent(node.requestedMemoryBytes, node.allocatableMemoryBytes)})
                        </td>
                        <td className="overview-numeric">
                          {formatMemory(node.usageMemoryBytes)}
                          {node.partialUsage ? ` (${node.observedPods}/${node.activePods})` : ''}
                        </td>
                        <td className="overview-numeric">
                          {node.activePods} / {node.allocatablePods ?? '—'} (
                          {formatPercent(node.activePods, node.allocatablePods)})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </>
        )}
      </section>

      <EventsPanel
        events={eventsQuery.data ?? []}
        showNamespace={true}
        scopeKey={`cluster:${username}`}
        title="Cluster events"
        loading={eventsQuery.isPending}
        error={eventsQuery.isError ? `Failed to load events: ${String(eventsQuery.error)}` : null}
      />
    </div>
  );
}

function ProjectOverview({
  namespace,
  username,
}: {
  namespace?: string;
  username: string;
}) {
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const enabled = Boolean(namespace);

  const podsQuery = useQuery({
    queryKey: ['overview', 'project', username, namespace ?? '', 'pods'],
    queryFn: ({ signal }) => fetchProjectPods(namespace!, signal),
    enabled,
    refetchOnWindowFocus: false,
  });

  const deploymentsQuery = useQuery({
    queryKey: ['overview', 'project', username, namespace ?? '', 'deployments'],
    queryFn: ({ signal }) => fetchProjectDeployments(namespace!, signal),
    enabled,
    refetchOnWindowFocus: false,
  });

  const quotasQuery = useQuery({
    queryKey: ['overview', 'project', username, namespace ?? '', 'quotas'],
    queryFn: ({ signal }) => fetchProjectQuotas(namespace!, signal),
    enabled,
    refetchOnWindowFocus: false,
  });

  const eventsQuery = useQuery({
    queryKey: ['overview', 'project', username, namespace ?? '', 'events'],
    queryFn: ({ signal }) => fetchProjectEvents(namespace!, signal),
    enabled,
    refetchOnWindowFocus: false,
  });

  const refreshAll = () => {
    if (!enabled) return;
    if (!podsQuery.isFetching) void podsQuery.refetch();
    if (!deploymentsQuery.isFetching) void deploymentsQuery.refetch();
    if (!quotasQuery.isFetching) void quotasQuery.refetch();
    if (!eventsQuery.isFetching) void eventsQuery.refetch();
  };

  const refreshRef = useRef(refreshAll);
  refreshRef.current = refreshAll;

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      refreshRef.current();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [enabled]);

  const anySuccessTs = Math.max(
    podsQuery.status === 'success' && !podsQuery.isError ? podsQuery.dataUpdatedAt : 0,
    deploymentsQuery.status === 'success' && !deploymentsQuery.isError
      ? deploymentsQuery.dataUpdatedAt
      : 0,
    quotasQuery.status === 'success' && !quotasQuery.isError ? quotasQuery.dataUpdatedAt : 0,
    eventsQuery.status === 'success' && !eventsQuery.isError ? eventsQuery.dataUpdatedAt : 0,
  );

  const requiredFailed = podsQuery.isError && deploymentsQuery.isError;

  useEffect(() => {
    if (anySuccessTs > 0 && !requiredFailed) {
      setLastUpdatedAt((prev) => (prev === null || anySuccessTs > prev ? anySuccessTs : prev));
    }
  }, [anySuccessTs, requiredFailed]);

  const summary = useMemo(
    () =>
      computeProjectSummary(
        podsQuery.data ?? [],
        deploymentsQuery.data ?? [],
        quotasQuery.data ?? [],
      ),
    [podsQuery.data, deploymentsQuery.data, quotasQuery.data],
  );

  if (!namespace) {
    return (
      <section>
        <h2>Project overview</h2>
        <p className="overview-muted">No project selected.</p>
      </section>
    );
  }

  const anyRefreshing =
    podsQuery.isFetching ||
    deploymentsQuery.isFetching ||
    quotasQuery.isFetching ||
    eventsQuery.isFetching;

  return (
    <div className="overview-stack">
      <section aria-label="Project summary">
        <header className="overview-section-header">
          <div>
            <h2>Project: {namespace}</h2>
            <p className="overview-meta">
              {lastUpdatedAt ? (
                <>
                  Last updated{' '}
                  <time dateTime={new Date(lastUpdatedAt).toISOString()}>
                    {formatUpdatedTime(lastUpdatedAt)}
                  </time>
                </>
              ) : (
                'Last updated —'
              )}
              {anyRefreshing && lastUpdatedAt ? ' · Refreshing…' : ''}
            </p>
          </div>
          <button type="button" onClick={refreshAll} disabled={anyRefreshing}>
            Refresh
          </button>
        </header>

        <div className="overview-cards">
          <article className="overview-card">
            <span className="overview-card-label">Deployments available</span>
            {deploymentsQuery.isError ? (
              <div className="overview-card-sub">Unavailable</div>
            ) : (
              <div className="overview-card-value">
                {deploymentsQuery.data
                  ? `${summary.availableDeployments} / ${summary.totalDeployments}`
                  : 'Loading…'}
              </div>
            )}
          </article>

          <article className="overview-card">
            <span className="overview-card-label">Pods</span>
            {podsQuery.isError ? (
              <div className="overview-card-sub">Unavailable</div>
            ) : !podsQuery.data ? (
              <div className="overview-card-value">Loading…</div>
            ) : (
              <>
                <div className="overview-card-value">{summary.totalPods}</div>
                <dl className="overview-phase-list">
                  {summary.podPhases.map((entry) => (
                    <div key={entry.phase} className="overview-phase-item">
                      <dt>{entry.phase}</dt>
                      <dd>{entry.count}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
          </article>
        </div>
      </section>

      <section aria-label="Resource quotas">
        <h2>Resource quotas</h2>
        {quotasQuery.isError ? (
          <p className="overview-muted">Resource quota information is unavailable for this project.</p>
        ) : quotasQuery.isPending && !quotasQuery.data ? (
          <p className="overview-muted">Loading resource quotas…</p>
        ) : summary.quotas.length === 0 ? (
          <p className="overview-muted">No ResourceQuota configured for this project.</p>
        ) : (
          <div className="overview-quota-list">
            {summary.quotas.map((quota) => (
              <div key={quota.name} className="overview-quota-item">
                <h3>{quota.name}</h3>
                <TableScroll label={`${quota.name} resource quota`}>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Resource</th>
                        <th scope="col">Used</th>
                        <th scope="col">Hard</th>
                        <th scope="col">Utilization</th>
                      </tr>
                    </thead>
                    <tbody>
                      {quota.rows.map((row) => (
                        <tr key={row.resource}>
                          <td>{row.resource}</td>
                          <td className="overview-numeric">{row.used}</td>
                          <td className="overview-numeric">{row.hard}</td>
                          <td className="overview-numeric">
                            {row.percent !== null ? `${row.percent.toFixed(1).replace(/\.0$/, '')}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableScroll>
              </div>
            ))}
          </div>
        )}
      </section>

      <EventsPanel
        events={eventsQuery.data ?? []}
        showNamespace={false}
        namespace={namespace}
        scopeKey={`project:${username}:${namespace}`}
        title="Project events"
        loading={eventsQuery.isPending}
        error={
          eventsQuery.isError ? 'Events are unavailable for this project.' : null
        }
      />
    </div>
  );
}
