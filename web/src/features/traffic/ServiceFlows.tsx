import { useMemo, useState } from 'react';
import { Icon } from '../../components/Icon';
import { Pagination, usePagination } from '../../components/Pagination';
import type { Topology, TopologyNode } from './topology';

export interface ServiceFlow {
  service: TopologyNode;
  slices: { node: TopologyNode; pods: { node: TopologyNode; ready: boolean }[] }[];
}

/** Groups the discovered flow edges by Service. Slices without a listed Service stay in the full topology only. */
export function serviceFlows(topology: Topology): ServiceFlow[] {
  const nodes = new Map(topology.nodes.map((node) => [node.id, node]));
  const targets = (from: string) =>
    topology.edges.flatMap((edge) => {
      const node = edge.kind === 'flow' && edge.from === from ? nodes.get(edge.to) : undefined;
      return node ? [{ node, ready: edge.ready !== false }] : [];
    });
  return topology.nodes
    .filter((node) => node.type === 'service')
    .map((service) => ({
      service,
      slices: targets(service.id).map(({ node }) => ({ node, pods: targets(node.id) })),
    }));
}

function flowStatus({ service, slices }: ServiceFlow, endpointsLoaded: boolean): { tone: string; label: string } {
  if (service.missing) return { tone: 'down', label: 'Missing' };
  if (service.breakpoints.some((bp) => bp.kind === 'no-matching-pods')) return { tone: 'down', label: 'No matching Pods' };
  if (service.breakpoints.length > 0) return { tone: 'down', label: 'No ready endpoints' };
  if (!endpointsLoaded) return { tone: 'unknown', label: 'Unknown' };
  if (slices.length === 0) return { tone: 'neutral', label: 'No endpoints' };
  return slices.some((slice) => slice.pods.some((pod) => !pod.ready))
    ? { tone: 'degraded', label: 'Partly ready' }
    : { tone: 'healthy', label: 'Ready' };
}

function Arrow() {
  return (
    <span className="traffic-flow-arrow">
      <Icon name="arrow" />
    </span>
  );
}

export function ServiceFlows({ topology, endpointsLoaded }: { topology: Topology; endpointsLoaded: boolean }) {
  const [search, setSearch] = useState('');
  const flows = useMemo(() => serviceFlows(topology), [topology]);
  const term = search.trim().toLowerCase();
  const matching = term
    ? flows.filter(({ service, slices }) =>
        [service.name, ...slices.flatMap((slice) => slice.pods.map((pod) => pod.node.name))].some((name) =>
          name.toLowerCase().includes(term),
        ),
      )
    : flows;
  const pager = usePagination(matching, 3, term);

  return (
    <section aria-label="Service flows">
      <header>
        <div>
          <h2>Flow Topology</h2>
          <p className="section-hint">Service → EndpointSlice → backing Pod, as configured in this project.</p>
        </div>
        {flows.length > 0 && (
          <div className="search-field">
            <Icon name="search" size={16} />
            <input
              type="search"
              aria-label="Filter services or pods"
              placeholder="Filter services or pods…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        )}
      </header>

      {matching.length === 0 ? (
        <p className="traffic-hint">
          {term ? 'No service flows match the current filter.' : 'No Services to show.'}
        </p>
      ) : (
        <ul className="traffic-flows">
          {pager.items.map((flow) => {
            const { service, slices } = flow;
            const status = flowStatus(flow, endpointsLoaded);
            return (
              <li key={service.id} className="traffic-flow" data-flow={service.name}>
                <div className="traffic-flow-card">
                  <div className="traffic-flow-head">
                    <span>Service</span>
                    <span className={`status-badge status-${status.tone}`}>{status.label}</span>
                  </div>
                  <strong>{service.name}</strong>
                  {service.details.map((detail, i) => <span key={i} className="mono">{detail}</span>)}
                </div>
                <div className="traffic-flow-branches">
                  {slices.length === 0 && (
                    <div className="traffic-flow-branch">
                      <Arrow />
                      <div className="traffic-flow-card traffic-flow-empty">
                        {endpointsLoaded ? 'No EndpointSlice for this Service.' : 'Endpoints are unavailable.'}
                      </div>
                    </div>
                  )}
                  {slices.map(({ node, pods }) => (
                    <div key={node.id} className="traffic-flow-branch">
                      <Arrow />
                      <div className="traffic-flow-card">
                        <div className="traffic-flow-head">
                          <span>Endpoints</span>
                          <span className="mono">{node.details[0]}</span>
                        </div>
                        <strong>{node.name}</strong>
                        {node.details.slice(1).map((detail, i) => <span key={i} className="mono">{detail}</span>)}
                      </div>
                      <Arrow />
                      <div className="traffic-flow-card">
                        <div className="traffic-flow-head">
                          <span>{pods.length > 1 ? 'Backing Pods' : 'Backing Pod'}</span>
                          <span className="mono">{[...new Set(pods.map((pod) => pod.node.namespace))].join(', ')}</span>
                        </div>
                        {pods.length === 0 && <span>No Pod is referenced.</span>}
                        {pods.map(({ node: pod, ready }) => (
                          <div key={pod.id} className="traffic-flow-pod">
                            <strong>{pod.name}</strong>
                            <span className="mono">{pod.details.join(' · ')}</span>
                            {!ready && <span className="status-badge status-degraded">Not ready</span>}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Pagination pager={pager} label="Service flows" noun="service flows" />
    </section>
  );
}
