import { useEffect } from 'react';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, segment } from '../../api/client';
import { collection } from '../../api/discovery';
import { EventsPanel } from '../../components/EventsPanel';
import { fetchProjectEvents } from '../overview/data';
import {
  claimCapacity, claimVolume, formatAge, objectKey, podsUsingClaim, pods, storagePhase, volumeClaims, volumes,
  type PersistentVolume, type PodObject, type VolumeClaim, type WorkloadScope, type WorkloadTabProps
} from './data';
import { CreateResource, Details, ResourceActions } from './ResourceActions';
import { useResourceList, type ResourceList } from './useResourceList';
import { accessKey, useAccessReview, useWorkloadView, WorkloadTable } from './Workloads';

const claimsPath = '/workloads/volume-claims';
const volumesPath = '/workloads/volumes';

function VolumeName({ claim }: { claim: VolumeClaim }) {
  const { volumesReadable } = useWorkloadView();
  const name = claimVolume(claim);
  if (!name) return <>—</>;
  return volumesReadable && claim.status?.phase === 'Bound' ? <Link to={volumesPath + '/' + segment(name)}>{name}</Link> : <>{name}</>;
}
function ClaimName({ volume }: { volume: PersistentVolume }) {
  const ref = volume.spec?.claimRef;
  if (!ref?.namespace || !ref.name) return <>—</>;
  // The bound UID travels with the navigation so a recreated claim with the same name can be recognized.
  return <Link to={`${claimsPath}/${segment(ref.namespace)}/${segment(ref.name)}`} state={{ claimUid: ref.uid } as object}>{ref.namespace}/{ref.name}</Link>;
}
function UsedBy({ claim, list }: { claim: VolumeClaim; list: ResourceList<PodObject> }) {
  if (list.error) return <>Unknown</>;
  if (list.isLoading) return <>Loading…</>;
  const names = podsUsingClaim(claim, list.allItems).map(pod => pod.metadata.name);
  return names.length ? <>{names.map(name => <div key={name}>{name}</div>)}</> : <>—</>;
}
const modes = (values?: string[]) => values?.length ? values.join(', ') : '—';
const claimModes = (claim: VolumeClaim) => modes(claim.status?.accessModes ?? claim.spec?.accessModes);

export function VolumeClaimsTab({ scope, namespaces, params }: WorkloadTabProps) {
  const list = useResourceList<VolumeClaim>(volumeClaims, scope);
  const podList = useResourceList<PodObject>(pods, scope);
  const { now } = useWorkloadView();
  const cluster = scope.kind === 'cluster';
  const [namespace, name] = params;
  return <section aria-label="Volume Claims">
    <header><h2>Volume Claims</h2><CreateResource resource={volumeClaims} {...{ scope, namespaces }} refresh={list.refetch} /></header>
    <WorkloadTable label="Volume Claims" list={list} headers={[
      'Name', ...(cluster ? ['Namespace'] : []), 'Status', 'Volume', 'Capacity', 'Access modes', 'StorageClass', 'Used by', 'Age', 'Actions'
    ]}>
      {list.items.map(item => <tr key={objectKey(item)}>
        <th scope="row"><Link to={`${claimsPath}/${segment(item.metadata.namespace!)}/${segment(item.metadata.name)}`}>{item.metadata.name}</Link></th>
        {cluster && <td>{item.metadata.namespace}</td>}
        <td className="workload-status">{storagePhase(item)}</td>
        <td className="workload-metrics"><VolumeName claim={item} /></td><td>{claimCapacity(item)}</td>
        <td>{claimModes(item)}</td><td>{item.spec?.storageClassName || '—'}</td>
        <td className="workload-metrics"><UsedBy claim={item} list={podList} /></td>
        <td>{formatAge(item.metadata.creationTimestamp, now)}</td>
        <td><ResourceActions key={item.metadata.uid} resource={volumeClaims} item={item} scope={scope} refresh={list.refetch} /></td>
      </tr>)}
    </WorkloadTable>
    {name && <ClaimDetails key={namespace + '/' + name} {...{ namespace, name, scope, list }} />}
  </section>;
}

function ClaimDetails({ namespace, name, scope, list }: {
  namespace: string; name: string; scope: WorkloadScope; list: ResourceList<VolumeClaim>;
}) {
  const { admin } = useWorkloadView();
  const navigate = useNavigate();
  const permitted = admin || scope.namespace === namespace;
  return <Details title={'Volume claim · ' + name} close={() => void navigate({ to: claimsPath })}>
    {permitted ? <ClaimContent {...{ namespace, name, scope, list }} /> : <p>Access denied</p>}
  </Details>;
}

function ClaimContent({ namespace, name, scope, list }: Parameters<typeof ClaimDetails>[0]) {
  const { now, events } = useWorkloadView();
  const claimUid = useRouterState({ select: state => (state.location.state as { claimUid?: string }).claimUid });
  const outside = scope.kind === 'project' && scope.namespace !== namespace;
  const listed = list.allItems.find(item => objectKey(item) === namespace + '/' + name);
  const needed = !listed && !list.isLoading;
  const review = useAccessReview(needed ? { group: '', resource: 'persistentvolumeclaims', verb: 'get', namespace, name } : undefined);
  const path = collection(volumeClaims, namespace) + '/' + segment(name);
  const single = useQuery({
    queryKey: ['workloads-object', path], enabled: needed && review.allowed, gcTime: 0, refetchInterval: 30_000,
    queryFn: ({ signal }): Promise<VolumeClaim> => api(path, 'GET', undefined, {}, signal)
  });
  const podList = useResourceList<PodObject>(pods, outside ? { kind: 'project', namespace } : scope, { watch: false });
  const outsideEvents = useQuery({
    queryKey: ['workloads', 'project', namespace, 'events'], enabled: outside, refetchInterval: 20_000,
    queryFn: ({ signal }) => fetchProjectEvents(namespace, signal)
  });
  const claim = listed ?? (review.allowed && !single.isError ? single.data : undefined);
  if (!claim) {
    const status = single.error instanceof ApiError ? single.error.status : 0;
    if (review.denied || status === 403) return <p>Access denied</p>;
    if (status === 404) return <p>This volume claim does not exist.</p>;
    if (review.error || single.error) return <p role="alert">The volume claim could not be loaded. Retrying…</p>;
    return <p role="status">Loading volume claim…</p>;
  }
  const replaced = claimUid && claim.metadata.uid && claimUid !== claim.metadata.uid;
  return <>
    {replaced && <p role="alert">This claim was recreated with the same name. It is not the claim bound to the selected volume.</p>}
    <dl className="resource-facts">
      <dt>Namespace</dt><dd>{namespace}</dd>
      <dt>Status</dt><dd>{storagePhase(claim)}</dd>
      <dt>Volume</dt><dd><VolumeName claim={claim} /></dd>
      <dt>Capacity</dt><dd>{claimCapacity(claim)}</dd>
      <dt>Access modes</dt><dd>{claimModes(claim)}</dd>
      <dt>StorageClass</dt><dd>{claim.spec?.storageClassName || '—'}</dd>
      <dt>Used by</dt><dd><UsedBy claim={claim} list={podList} /></dd>
      <dt>Age</dt><dd>{formatAge(claim.metadata.creationTimestamp, now)}</dd>
    </dl>
    <EventsPanel {...events} {...(outside ? {
      events: outsideEvents.data ?? [], loading: outsideEvents.isLoading, error: outsideEvents.error?.message
    } : {})} title="Volume claim events" namespace={namespace} showNamespace={false}
      target={{ ...claim.metadata, kind: 'PersistentVolumeClaim' }} />
  </>;
}

export function VolumesTab({ scope, namespaces, params }: WorkloadTabProps) {
  const list = useResourceList<PersistentVolume>(volumes, scope);
  const { now } = useWorkloadView();
  const navigate = useNavigate();
  const client = useQueryClient();
  const denied = list.error instanceof ApiError && list.error.status === 403;
  useEffect(() => {
    if (denied) void client.invalidateQueries({ queryKey: accessKey });
  }, [denied, client]);
  const [name] = params;
  const details = list.items.find(item => item.metadata.name === name);
  return <section aria-label="Volumes">
    <header><h2>Volumes</h2><CreateResource resource={volumes} {...{ scope, namespaces }} refresh={list.refetch} /></header>
    <WorkloadTable label="Volumes" list={list} headers={[
      'Name', 'Status', 'Capacity', 'Access modes', 'Reclaim policy', 'StorageClass', 'Claim', 'Age', 'Actions'
    ]}>
      {list.items.map(item => <tr key={item.metadata.name}>
        <th scope="row"><Link to={volumesPath + '/' + segment(item.metadata.name)}>{item.metadata.name}</Link></th>
        <td className="workload-status">{storagePhase(item)}</td><td>{item.spec?.capacity?.storage ?? '—'}</td>
        <td>{modes(item.spec?.accessModes)}</td><td>{item.spec?.persistentVolumeReclaimPolicy ?? '—'}</td>
        <td>{item.spec?.storageClassName || '—'}</td><td className="workload-metrics"><ClaimName volume={item} /></td>
        <td>{formatAge(item.metadata.creationTimestamp, now)}</td>
        <td><ResourceActions key={item.metadata.uid} resource={volumes} item={item} scope={scope} refresh={list.refetch} /></td>
      </tr>)}
    </WorkloadTable>
    {name && <Details title={'Volume · ' + name} close={() => void navigate({ to: volumesPath })}>
      {details ? <dl className="resource-facts">
        <dt>Status</dt><dd>{storagePhase(details)}</dd>
        <dt>Capacity</dt><dd>{details.spec?.capacity?.storage ?? '—'}</dd>
        <dt>Access modes</dt><dd>{modes(details.spec?.accessModes)}</dd>
        <dt>Reclaim policy</dt><dd>{details.spec?.persistentVolumeReclaimPolicy ?? '—'}</dd>
        <dt>StorageClass</dt><dd>{details.spec?.storageClassName || '—'}</dd>
        <dt>Claim</dt><dd><ClaimName volume={details} /></dd>
        <dt>Age</dt><dd>{formatAge(details.metadata.creationTimestamp, now)}</dd>
      </dl> : denied ? <p>Access denied</p>
        : list.isLoading ? <p role="status">Loading volume…</p>
          : list.error ? <p role="alert">The volume could not be loaded.</p> : <p>This volume does not exist.</p>}
    </Details>}
  </section>;
}
