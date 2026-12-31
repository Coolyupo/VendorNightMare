import { formatAge, type PodObject, type WorkloadScope } from '../workloads/data';
import { CreateResource, ResourceActions } from '../workloads/ResourceActions';
import type { ResourceList } from '../workloads/useResourceList';
import { WorkloadTable } from '../workloads/Workloads';
import {
  endpointSlices,
  ingresses,
  networkPolicies,
  services,
  type EndpointSliceObject,
  type IngressBackend,
  type IngressObject,
  type NetworkPolicyObject,
  type ServiceObject,
} from './resources';
import {
  SERVICE_NAME_LABEL,
  formatSelector,
  isEndpointReady,
  matchesSelector,
  policyDirections,
} from './topology';

function formatBackend(backend: IngressBackend | undefined): string {
  if (backend?.service?.name) {
    const port = backend.service.port?.number ?? backend.service.port?.name;
    return port !== undefined ? `${backend.service.name}:${port}` : backend.service.name;
  }
  if (backend?.resource) {
    return `${backend.resource.kind || 'Resource'}/${backend.resource.name || '—'}`;
  }
  return '—';
}

export function IngressesTable({
  list,
  scope,
  now,
}: {
  list: ResourceList<IngressObject>;
  scope: WorkloadScope;
  now: number;
}) {
  return (
    <section aria-label="Ingresses">
      <header>
        <h2>Ingresses</h2>
        <CreateResource
          resource={ingresses}
          scope={scope}
          namespaces={scope.namespace ? [scope.namespace] : []}
          refresh={list.refetch}
        />
      </header>
      <WorkloadTable
        label="Ingresses"
        headers={['Name', 'Class', 'Hosts', 'Routes', 'TLS', 'Address', 'Age', 'Actions']}
        list={list}
      >
        {list.items.length === 0 ? (
          <tr>
            <td colSpan={8}>No Ingresses in this project.</td>
          </tr>
        ) : (
          list.items.map((ing) => {
            const hosts = [
              ...new Set(
                (ing.spec?.rules ?? []).map((r) => r.host?.trim() || '*'),
              ),
            ];
            const routes: string[] = [];
            for (const rule of ing.spec?.rules ?? []) {
              const host = rule.host?.trim() || '*';
              for (const p of rule.http?.paths ?? []) {
                routes.push(`${host}${p.path || '/'} → ${formatBackend(p.backend)}`);
              }
            }
            if (ing.spec?.defaultBackend) {
              routes.push(`default → ${formatBackend(ing.spec.defaultBackend)}`);
            }
            const tls = (ing.spec?.tls ?? [])
              .map((t) => t.secretName || (t.hosts ?? []).join(', ') || 'TLS')
              .join(', ');
            const addresses = (ing.status?.loadBalancer?.ingress ?? [])
              .map((addr) => addr.ip || addr.hostname)
              .filter(Boolean)
              .join(', ');

            return (
              <tr key={ing.metadata.name}>
                <th scope="row">{ing.metadata.name}</th>
                <td>{ing.spec?.ingressClassName || '—'}</td>
                <td>{hosts.length ? hosts.join(', ') : '—'}</td>
                <td>{routes.length ? routes.join('; ') : '—'}</td>
                <td>{tls || '—'}</td>
                <td>{addresses || '—'}</td>
                <td>{formatAge(ing.metadata.creationTimestamp, now)}</td>
                <td>
                  <ResourceActions
                    resource={ingresses}
                    item={ing}
                    scope={scope}
                    refresh={list.refetch}
                  />
                </td>
              </tr>
            );
          })
        )}
      </WorkloadTable>
    </section>
  );
}

export function ServicesTable({
  list,
  scope,
  now,
}: {
  list: ResourceList<ServiceObject>;
  scope: WorkloadScope;
  now: number;
}) {
  return (
    <section aria-label="Services">
      <header>
        <h2>Services</h2>
        <CreateResource
          resource={services}
          scope={scope}
          namespaces={scope.namespace ? [scope.namespace] : []}
          refresh={list.refetch}
        />
      </header>
      <WorkloadTable
        label="Services"
        headers={['Name', 'Type', 'Cluster IP', 'Ports', 'Selector', 'Age', 'Actions']}
        list={list}
      >
        {list.items.length === 0 ? (
          <tr>
            <td colSpan={7}>No Services in this project.</td>
          </tr>
        ) : (
          list.items.map((svc) => {
            const ports = (svc.spec?.ports ?? []).map((p) => {
              const proto = p.protocol || 'TCP';
              const target = p.targetPort !== undefined ? ` → ${p.targetPort}` : '';
              return `${p.port}/${proto}${target}`;
            });
            const selectorEntries = Object.entries(svc.spec?.selector ?? {}).map(
              ([k, v]) => `${k}=${v}`,
            );

            return (
              <tr key={svc.metadata.name}>
                <th scope="row">{svc.metadata.name}</th>
                <td>{svc.spec?.type || 'ClusterIP'}</td>
                <td>{svc.spec?.clusterIP || svc.spec?.externalName || '—'}</td>
                <td>{ports.length ? ports.join(', ') : '—'}</td>
                <td>{selectorEntries.length ? selectorEntries.join(', ') : '—'}</td>
                <td>{formatAge(svc.metadata.creationTimestamp, now)}</td>
                <td>
                  <ResourceActions
                    resource={services}
                    item={svc}
                    scope={scope}
                    refresh={list.refetch}
                  />
                </td>
              </tr>
            );
          })
        )}
      </WorkloadTable>
    </section>
  );
}

export function EndpointsTable({
  list,
  scope,
  now,
}: {
  list: ResourceList<EndpointSliceObject>;
  scope: WorkloadScope;
  now: number;
}) {
  return (
    <section aria-label="Endpoints">
      <header>
        <h2>Endpoints</h2>
        <CreateResource
          resource={endpointSlices}
          scope={scope}
          namespaces={scope.namespace ? [scope.namespace] : []}
          refresh={list.refetch}
        />
      </header>
      <WorkloadTable
        label="Endpoints"
        headers={['EndpointSlice', 'Service', 'Address', 'Ports', 'Ready', 'Pod', 'Age', 'Actions']}
        list={list}
      >
        {list.items.length === 0 ? (
          <tr>
            <td colSpan={8}>No EndpointSlices in this project.</td>
          </tr>
        ) : (
          list.items.flatMap((slice) => {
            const serviceName = slice.metadata.labels?.[SERVICE_NAME_LABEL] || '—';
            const ports = (slice.ports ?? [])
              .filter((p) => p.port !== undefined)
              .map((p) => `${p.port}/${p.protocol || 'TCP'}`)
              .join(', ');
            const entries = slice.endpoints ?? [];
            const age = formatAge(slice.metadata.creationTimestamp, now);
            const actions = (
              <ResourceActions
                resource={endpointSlices}
                item={slice}
                scope={scope}
                refresh={list.refetch}
              />
            );

            if (entries.length === 0) {
              return [
                <tr key={slice.metadata.name}>
                  <th scope="row">{slice.metadata.name}</th>
                  <td>{serviceName}</td>
                  <td>—</td>
                  <td>{ports || '—'}</td>
                  <td>Not ready</td>
                  <td>—</td>
                  <td>{age}</td>
                  <td>{actions}</td>
                </tr>,
              ];
            }

            const rows: Array<{ addr: string; ready: boolean; pod: string }> = [];
            for (const ep of entries) {
              const ready = isEndpointReady(ep);
              const pod =
                ep.targetRef?.kind === 'Pod' && ep.targetRef.name
                  ? ep.targetRef.namespace && ep.targetRef.namespace !== slice.metadata.namespace
                    ? `${ep.targetRef.namespace}/${ep.targetRef.name}`
                    : ep.targetRef.name
                  : '—';
              for (const addr of ep.addresses ?? ['—']) {
                rows.push({ addr, ready, pod });
              }
            }

            return rows.map((row, idx) => (
              <tr key={`${slice.metadata.name}:${idx}:${row.addr}`}>
                <th scope="row">{slice.metadata.name}</th>
                <td>{serviceName}</td>
                <td>{row.addr}</td>
                <td>{ports || '—'}</td>
                <td>
                  <span
                    className={`traffic-ready-badge ${row.ready ? 'traffic-ready-yes' : 'traffic-ready-no'}`}
                  >
                    {row.ready ? 'Ready' : 'Not ready'}
                  </span>
                </td>
                <td>{row.pod}</td>
                <td>{age}</td>
                <td>{idx === 0 ? actions : null}</td>
              </tr>
            ));
          })
        )}
      </WorkloadTable>
    </section>
  );
}

export function NetworkPoliciesTable({
  list,
  pods,
  podsLoaded,
  scope,
  now,
}: {
  list: ResourceList<NetworkPolicyObject>;
  pods: PodObject[];
  podsLoaded: boolean;
  scope: WorkloadScope;
  now: number;
}) {
  return (
    <section aria-label="Network Policies">
      <header>
        <h2>Network Policies</h2>
        <CreateResource
          resource={networkPolicies}
          scope={scope}
          namespaces={scope.namespace ? [scope.namespace] : []}
          refresh={list.refetch}
        />
      </header>
      <WorkloadTable
        label="Network Policies"
        headers={['Name', 'Pod selector', 'Directions', 'Applied Pods', 'Age', 'Actions']}
        list={list}
      >
        {list.items.length === 0 ? (
          <tr>
            <td colSpan={6}>No NetworkPolicies in this project.</td>
          </tr>
        ) : (
          list.items.map((policy) => {
            const matchedPods = podsLoaded
              ? pods
                  .filter((p) => matchesSelector(policy.spec?.podSelector, p.metadata.labels))
                  .map((p) => p.metadata.name)
              : null;

            return (
              <tr key={policy.metadata.name}>
                <th scope="row">{policy.metadata.name}</th>
                <td>{formatSelector(policy.spec?.podSelector)}</td>
                <td>{policyDirections(policy).join(', ')}</td>
                <td>
                  {matchedPods === null
                    ? '—'
                    : matchedPods.length > 0
                      ? matchedPods.join(', ')
                      : 'None'}
                </td>
                <td>{formatAge(policy.metadata.creationTimestamp, now)}</td>
                <td>
                  <ResourceActions
                    resource={networkPolicies}
                    item={policy}
                    scope={scope}
                    refresh={list.refetch}
                  />
                </td>
              </tr>
            );
          })
        )}
      </WorkloadTable>
    </section>
  );
}
