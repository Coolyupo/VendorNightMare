import { useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { api, segment } from '../../api/client';
import { collection, type Resource } from '../../api/discovery';
import { ConfirmDialog } from '../../components/Dialog';
import { useWorkloadAccess } from '../../rbac/Can';
import { ResourceEditor } from '../ResourceEditor';
import { pods as podsResource, type PodObject, type WorkloadObject, type WorkloadScope } from '../workloads/data';
import { ResourceActions } from '../workloads/ResourceActions';
import { useResourceList } from '../workloads/useResourceList';
import {
  endpointSlices as endpointSlicesResource,
  ingresses as ingressesResource,
  networkPolicies as networkPoliciesResource,
  services as servicesResource,
  type EndpointSliceObject,
  type IngressObject,
  type NetworkPolicyObject,
  type ServiceObject,
} from './resources';
import { buildTopology, type TopologyNode } from './topology';
import { TrafficGraph } from './TrafficGraph';
import {
  EndpointsTable,
  IngressesTable,
  NetworkPoliciesTable,
  ServicesTable,
} from './TrafficTables';
import './traffic.css';

const TABS = [
  { id: 'topology', label: 'Topology', to: '/traffic' },
  { id: 'ingresses', label: 'Ingresses', to: '/traffic/ingresses' },
  { id: 'services', label: 'Services', to: '/traffic/services' },
  { id: 'endpoints', label: 'Endpoints', to: '/traffic/endpoints' },
  { id: 'network-policies', label: 'Network Policies', to: '/traffic/network-policies' },
] as const;

type TrafficTabId = (typeof TABS)[number]['id'];

function parseTab(pathname: string): TrafficTabId | null {
  const clean = pathname.replace(/\/+$/, '');
  if (clean === '/traffic') return 'topology';
  const match = TABS.find((t) => t.id !== 'topology' && t.to === clean);
  return match ? match.id : null;
}

export function Traffic({
  namespace,
  pathname,
}: {
  namespace?: string;
  pathname: string;
}) {
  if (!namespace) {
    return (
      <section>
        <p>No project is available for Traffic.</p>
      </section>
    );
  }

  return <ProjectTraffic key={namespace} namespace={namespace} pathname={pathname} />;
}

function ProjectTraffic({
  namespace,
  pathname,
}: {
  namespace: string;
  pathname: string;
}) {
  const scope: WorkloadScope = useMemo(
    () => ({ kind: 'project', namespace }),
    [namespace],
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const ingressList = useResourceList<IngressObject>(ingressesResource, scope);
  const serviceList = useResourceList<ServiceObject>(servicesResource, scope);
  const sliceList = useResourceList<EndpointSliceObject>(endpointSlicesResource, scope);
  const podList = useResourceList<PodObject>(podsResource, scope);
  const policyList = useResourceList<NetworkPolicyObject>(networkPoliciesResource, scope);

  const snapshot = useMemo(
    () => ({
      ingresses: {
        loaded: !ingressList.isLoading && !ingressList.error,
        items: ingressList.items,
      },
      services: {
        loaded: !serviceList.isLoading && !serviceList.error,
        items: serviceList.items,
      },
      endpointSlices: {
        loaded: !sliceList.isLoading && !sliceList.error,
        items: sliceList.items,
      },
      pods: {
        loaded: !podList.isLoading && !podList.error,
        items: podList.items,
      },
      networkPolicies: {
        loaded: !policyList.isLoading && !policyList.error,
        items: policyList.items,
      },
    }),
    [ingressList, serviceList, sliceList, podList, policyList],
  );

  const topology = useMemo(() => buildTopology(snapshot), [snapshot]);
  const selectedNode = useMemo(
    () => (selected ? topology.nodes.find((n) => n.id === selected) ?? null : null),
    [selected, topology.nodes],
  );

  const activeTab = parseTab(pathname);

  const failedSources: string[] = [];
  if (ingressList.error) failedSources.push('Ingresses');
  if (serviceList.error) failedSources.push('Services');
  if (sliceList.error) failedSources.push('Endpoints');
  if (podList.error) failedSources.push('Pods');
  if (policyList.error) failedSources.push('Network Policies');

  const coreLoading = ingressList.isLoading || serviceList.isLoading || sliceList.isLoading;
  const coreErrors = Boolean(ingressList.error || serviceList.error || sliceList.error);
  const isEmptyProject =
    !coreLoading &&
    !coreErrors &&
    ingressList.items.length === 0 &&
    serviceList.items.length === 0 &&
    sliceList.items.length === 0;

  function resolveSelectedResource(node: TopologyNode): {
    resource: Resource;
    item: WorkloadObject;
    refresh: () => Promise<unknown>;
  } | null {
    if (node.missing) return null;
    switch (node.type) {
      case 'ingress': {
        const item = ingressList.items.find((i) => i.metadata.name === node.name);
        return item ? { resource: ingressesResource, item, refresh: ingressList.refetch } : null;
      }
      case 'service': {
        const item = serviceList.items.find((s) => s.metadata.name === node.name);
        return item ? { resource: servicesResource, item, refresh: serviceList.refetch } : null;
      }
      case 'endpoints': {
        const item = sliceList.items.find((s) => s.metadata.name === node.name);
        return item ? { resource: endpointSlicesResource, item, refresh: sliceList.refetch } : null;
      }
      case 'pod': {
        if (!node.resolved) return null;
        const item = podList.items.find(
          (p) =>
            p.metadata.name === node.name &&
            (p.metadata.namespace ?? namespace) === node.namespace &&
            (!node.uid || p.metadata.uid === node.uid),
        );
        return item ? { resource: podsResource, item, refresh: podList.refetch } : null;
      }
      case 'policy': {
        const item = policyList.items.find((p) => p.metadata.name === node.name);
        return item ? { resource: networkPoliciesResource, item, refresh: policyList.refetch } : null;
      }
    }
  }

  const selectedTarget = selectedNode ? resolveSelectedResource(selectedNode) : null;

  return (
    <div className="traffic">
      <p className="traffic-scope-note">Project: {namespace}</p>
      <nav className="workload-tabs" aria-label="Traffic sections">
        {TABS.map((tab) => (
          <Link
            key={tab.id}
            to={tab.to}
            activeOptions={{ exact: true }}
            aria-current={activeTab === tab.id ? 'page' : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      {activeTab === null && <section>Unknown traffic tab.</section>}

      {activeTab === 'topology' && (
        <section aria-label="Traffic topology">
          <header className="traffic-header">
            <h2>Flow topology</h2>
            <p className="traffic-hint">
              Select a node to highlight connected upstream and downstream paths. Press Esc to clear.
            </p>
          </header>

          {failedSources.length > 0 && (
            <p role="alert" className="traffic-warning">
              Could not load {failedSources.join(', ')}. Breakpoints depending on unavailable data are not evaluated.
            </p>
          )}

          {coreLoading ? (
            <p role="status">Loading traffic topology…</p>
          ) : isEmptyProject ? (
            <div className="traffic-empty">
              <p>No Ingresses, Services, or Endpoints are configured in {namespace}.</p>
              {policyList.items.length > 0 && (
                <p>
                  This project has {policyList.items.length}{' '}
                  {policyList.items.length === 1 ? 'NetworkPolicy' : 'NetworkPolicies'}.{' '}
                  <Link to="/traffic/network-policies">View Network Policies</Link>
                </p>
              )}
            </div>
          ) : (
            <>
              <TrafficGraph
                topology={topology}
                selected={selected}
                onSelect={setSelected}
              />

              {selectedNode && (
                <section className="traffic-summary" aria-label="Selected node summary">
                  <header className="traffic-summary-header">
                    <div>
                      <h3>
                        {selectedNode.name}
                        {selectedNode.missing ? ' (missing)' : ''}
                      </h3>
                      <p className="traffic-summary-type">
                        {selectedNode.type} · {selectedNode.namespace || namespace}
                      </p>
                    </div>
                    <div className="traffic-summary-actions">
                      {selectedTarget &&
                        (selectedNode.type === 'pod' ? (
                          <TrafficPodActions
                            pod={selectedTarget.item as PodObject}
                            namespace={selectedNode.namespace || namespace}
                            refresh={selectedTarget.refresh}
                          />
                        ) : (
                          <ResourceActions
                            resource={selectedTarget.resource}
                            item={selectedTarget.item}
                            scope={scope}
                            refresh={selectedTarget.refresh}
                          />
                        ))}
                      <button type="button" className="text" onClick={() => setSelected(null)}>
                        Clear selection
                      </button>
                    </div>
                  </header>

                  <dl className="resource-facts">
                    <dt>Details</dt>
                    <dd>{selectedNode.details.length ? selectedNode.details.join(' · ') : '—'}</dd>
                    {selectedNode.type === 'pod' && !selectedNode.resolved && (
                      <>
                        <dt>Reference</dt>
                        <dd>
                          Pod identity could not be verified in {namespace}; resource actions are
                          disabled.
                        </dd>
                      </>
                    )}
                    {selectedNode.policies && (
                      <>
                        <dt>Network Policies</dt>
                        <dd>
                          {selectedNode.policies.length ? selectedNode.policies.join(', ') : 'None'}
                        </dd>
                      </>
                    )}
                    {selectedNode.breakpoints.length > 0 && (
                      <>
                        <dt>Breakpoints</dt>
                        <dd>
                          <ul className="traffic-breakpoint-list">
                            {selectedNode.breakpoints.map((bp) => (
                              <li key={bp.kind}>{bp.message}</li>
                            ))}
                          </ul>
                        </dd>
                      </>
                    )}
                  </dl>
                </section>
              )}
            </>
          )}
        </section>
      )}

      {activeTab === 'ingresses' && (
        <IngressesTable list={ingressList} scope={scope} now={now} />
      )}
      {activeTab === 'services' && (
        <ServicesTable list={serviceList} scope={scope} now={now} />
      )}
      {activeTab === 'endpoints' && (
        <EndpointsTable list={sliceList} scope={scope} now={now} />
      )}
      {activeTab === 'network-policies' && (
        <NetworkPoliciesTable
          list={policyList}
          pods={podList.items}
          podsLoaded={!podList.isLoading && !podList.error}
          scope={scope}
          now={now}
        />
      )}
    </div>
  );
}

/**
 * Pod actions in the Traffic topology summary freeze the verified Pod UID when Delete is opened
 * and send Kubernetes DeleteOptions preconditions.uid so a same-name replacement Pod cannot be deleted.
 */
function TrafficPodActions({
  pod,
  namespace,
  refresh,
}: {
  pod: PodObject;
  namespace: string;
  refresh: () => Promise<unknown>;
}) {
  const name = pod.metadata.name;
  const uid = pod.metadata.uid;
  const read = useWorkloadAccess({ group: '', resource: 'pods', verb: 'get', namespace, name }, false);
  const edit = useWorkloadAccess({ group: '', resource: 'pods', verb: 'update', namespace, name }, false);
  const remove = useWorkloadAccess(
    { group: '', resource: 'pods', verb: 'delete', namespace, name },
    false,
    Boolean(uid),
  );
  const [yamlOpen, setYamlOpen] = useState(false);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const path = `${collection(podsResource, namespace)}/${segment(name)}`;

  return (
    <div className="workload-actions">
      {read && (
        <button type="button" onClick={() => setYamlOpen(true)}>
          YAML
        </button>
      )}
      {remove && uid && (
        <button type="button" onClick={() => setDeletingUid(uid)}>
          Delete
        </button>
      )}
      {yamlOpen && (
        <ResourceEditor
          resource={podsResource}
          namespace={namespace}
          name={name}
          saveAllowed={edit}
          lockIdentity
          onClose={() => setYamlOpen(false)}
          onSaved={() => {
            setYamlOpen(false);
            void refresh();
          }}
        />
      )}
      {deletingUid && (
        <ConfirmDialog
          title={`Delete ${name}`}
          requireText={name}
          confirmLabel="Delete"
          danger
          onClose={() => setDeletingUid(null)}
          onConfirm={async () => {
            await api(path, 'DELETE', {
              apiVersion: 'v1',
              kind: 'DeleteOptions',
              preconditions: { uid: deletingUid },
            });
            await refresh();
          }}
        >
          <p>
            Type <strong>{name}</strong> to delete this Pod in {namespace}.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
