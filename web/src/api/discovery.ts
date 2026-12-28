import { api, segment } from './client';
export type Resource = {
  group: string;
  version: string;
  name: string;
  kind: string;
  namespaced: boolean;
  verbs: string[];
};
export function prefix(r: Resource) {
  return r.group ? '/apis/' + segment(r.group) + '/' + segment(r.version) : '/api/' + segment(r.version);
}
export function collection(r: Resource, ns: string) {
  return prefix(r) + (r.namespaced ? '/namespaces/' + segment(ns) : '') + '/' + segment(r.name);
}
export async function discover() {
  const resources: Resource[] = [],
    errors: string[] = [];
  for (const root of ['/api', '/apis']) {
    try {
      let doc;
      try {
        doc = await api(root, 'GET', undefined, {
          Accept: 'application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList'
        });
      } catch (e) {
        if ((e as {
          status: number;
        }).status !== 406) throw e;
      }
      if (doc?.kind === 'APIGroupDiscoveryList') {
        for (const g of doc.items) for (const v of g.versions) for (const r of v.resources || []) resources.push({
          group: g.metadata.name || '',
          version: v.version,
          name: r.resource,
          kind: r.responseKind?.kind || r.resource,
          namespaced: r.scope === 'Namespaced',
          verbs: r.verbs || []
        });
        continue;
      }
      const versions: string[] = root === '/api' ? ['v1'] : (await api('/apis')).groups.flatMap((g: any) => g.versions.map((v: any) => v.groupVersion));
      for (const gv of versions) {
        try {
          const d = await api(root + '/' + gv);
          for (const r of d.resources) resources.push({
            ...r,
            group: gv.includes('/') ? gv.split('/')[0] : '',
            version: gv.split('/').pop()!
          });
        } catch {
          errors.push(gv);
        }
      }
    } catch {
      errors.push(root);
    }
  }
  return {
    resources: resources.filter(r => !r.name.includes('/') && r.verbs.includes('list')),
    errors
  };
}
export async function schema(r: Resource) {
  const index = await api('/openapi/v3');
  const url = index.paths?.[prefix(r).slice(1)]?.serverRelativeURL;
  if (url?.startsWith('/openapi/v3/')) return api(url);
}
