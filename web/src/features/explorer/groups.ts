import type { Resource } from '../../api/discovery';

export const EXPLORER_CATEGORIES = [
  'Workloads',
  'Cluster',
  'Networking',
  'Storage',
  'Configuration',
  'Access control',
  'Platform',
  'Custom resources',
] as const;

export type ExplorerCategory = (typeof EXPLORER_CATEGORIES)[number];

/**
 * Resources with dedicated console pages, keyed strictly by `${group}/${name}`
 * so third-party CRDs that happen to share a kind (e.g. Service) are preserved.
 */
const EXCLUDED_KEYS = new Set<string>([
  '/pods',
  '/persistentvolumeclaims',
  '/persistentvolumes',
  '/configmaps',
  '/secrets',
  '/services',
  '/endpoints',
  'apps/deployments',
  'autoscaling/horizontalpodautoscalers',
  'networking.k8s.io/ingresses',
  'extensions/ingresses',
  'networking.k8s.io/networkpolicies',
  'discovery.k8s.io/endpointslices',
  'tenancy.akuma.io/tenants',
  'iam.akuma.io/users',
  'iam.akuma.io/groups',
]);

export function resourceKey(group: string, name: string): string {
  return `${group}/${name}`;
}

export function isExcludedResource(group: string, name: string): boolean {
  return EXCLUDED_KEYS.has(resourceKey(group, name));
}

export function categorizeResource(r: Resource): ExplorerCategory {
  if (r.group === '') {
    if (r.name === 'replicationcontrollers') return 'Workloads';
    if (r.name === 'resourcequotas' || r.name === 'limitranges') return 'Configuration';
    if (r.name === 'serviceaccounts') return 'Access control';
    return 'Cluster';
  }
  if (['apps', 'batch', 'autoscaling', 'policy', 'scheduling.k8s.io'].includes(r.group)) {
    return 'Workloads';
  }
  if (['networking.k8s.io', 'discovery.k8s.io', 'extensions'].includes(r.group)) {
    return 'Networking';
  }
  if (['storage.k8s.io', 'snapshot.storage.k8s.io'].includes(r.group)) {
    return 'Storage';
  }
  if (
    ['rbac.authorization.k8s.io', 'authentication.k8s.io', 'authorization.k8s.io'].includes(r.group)
  ) {
    return 'Access control';
  }
  if (
    [
      'coordination.k8s.io',
      'node.k8s.io',
      'apiregistration.k8s.io',
      'apiextensions.k8s.io',
      'admissionregistration.k8s.io',
      'certificates.k8s.io',
      'events.k8s.io',
      'flowcontrol.apiserver.k8s.io',
      'internal.apiserver.k8s.io',
      'resource.k8s.io',
    ].includes(r.group)
  ) {
    return 'Cluster';
  }
  if (r.group === 'akuma.io' || r.group.endsWith('.akuma.io')) {
    return 'Platform';
  }
  return 'Custom resources';
}

export function explorerPath(r: Pick<Resource, 'group' | 'name'>): string {
  return `/explorer/${encodeURIComponent(r.group || 'core')}/${encodeURIComponent(r.name)}`;
}

export type ParsedExplorerPath =
  | { mode: 'list' }
  | { mode: 'detail'; group: string; name: string }
  | { mode: 'invalid' };

export function parseExplorerPath(pathname: string): ParsedExplorerPath {
  const clean = pathname.replace(/\/+$/, '');
  if (clean === '/explorer') return { mode: 'list' };
  if (!clean.startsWith('/explorer/')) return { mode: 'invalid' };
  const segments = clean.slice('/explorer/'.length).split('/');
  if (segments.length !== 2 || !segments[0] || !segments[1]) return { mode: 'invalid' };
  try {
    const rawGroup = decodeURIComponent(segments[0]);
    const name = decodeURIComponent(segments[1]);
    if (!name || name.includes('/')) return { mode: 'invalid' };
    return { mode: 'detail', group: rawGroup === 'core' ? '' : rawGroup, name };
  } catch {
    return { mode: 'invalid' };
  }
}

export interface GroupedResources {
  category: ExplorerCategory;
  items: Resource[];
}

export function filterAndGroupResources(
  resources: Resource[],
  search: string,
): { groups: GroupedResources[]; duplicateKinds: Set<string> } {
  const term = search.trim().toLowerCase();
  const filtered = term
    ? resources.filter((r) => {
        const groupText = (r.group || 'core').toLowerCase();
        return (
          r.kind.toLowerCase().includes(term) ||
          r.name.toLowerCase().includes(term) ||
          groupText.includes(term)
        );
      })
    : resources;

  const kindCounts = new Map<string, number>();
  for (const r of filtered) {
    kindCounts.set(r.kind, (kindCounts.get(r.kind) ?? 0) + 1);
  }
  const duplicateKinds = new Set<string>();
  for (const [kind, count] of kindCounts.entries()) {
    if (count > 1) duplicateKinds.add(kind);
  }

  const byCategory = new Map<ExplorerCategory, Resource[]>();
  for (const r of filtered) {
    const cat = categorizeResource(r);
    const list = byCategory.get(cat);
    if (list) list.push(r);
    else byCategory.set(cat, [r]);
  }

  const groups: GroupedResources[] = [];
  for (const category of EXPLORER_CATEGORIES) {
    const items = byCategory.get(category);
    if (!items || items.length === 0) continue;
    items.sort((a, b) => {
      const kindCmp = a.kind.localeCompare(b.kind);
      if (kindCmp !== 0) return kindCmp;
      const nameCmp = a.name.localeCompare(b.name);
      if (nameCmp !== 0) return nameCmp;
      return a.group.localeCompare(b.group);
    });
    groups.push({ category, items });
  }

  return { groups, duplicateKinds };
}
