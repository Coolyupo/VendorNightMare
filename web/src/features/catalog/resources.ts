import { segment } from '../../api/client';
export const group = 'catalog.akuma.io';
const root = `/apis/${group}/v1alpha1`;
export const templatesPath = root + '/catalogtemplates';
export const releasePath = (ns: string, name?: string) => `${root}/namespaces/${segment(ns)}/catalogreleases` + (name ? '/' + segment(name) : '');
type Meta = {
  name: string;
  namespace?: string;
  generation?: number;
  resourceVersion?: string;
  deletionTimestamp?: string;
};
export type Template = {
  metadata: Meta;
  spec: {
    sourceName: string;
    chart: string;
    version: string;
    digest: string;
    displayName: string;
    category?: string;
    description?: string;
    valuesSchema?: Record<string, any>;
  };
};
export type Condition = {
  type: string;
  status: string;
  reason: string;
  message?: string;
  observedGeneration?: number;
};
export type Release = {
  metadata: Meta;
  spec: {
    templateRef: {
      name: string;
    };
    values?: Record<string, any>;
    paused?: boolean;
  };
  status?: {
    phase?: string;
    conditions?: Condition[];
  };
};
/** Newest first; a pre-release sorts below its release. */
export function byVersion(a: Template, b: Template) {
  const split = (t: Template) => {
      const [core, pre = ''] = t.spec.version.replace(/^v/, '').split('+')[0].split(/-(.*)/s);
      return {
        core,
        pre
      };
    },
    x = split(a),
    y = split(b),
    compare = (p: string, q: string) => p.localeCompare(q, 'en', {
      numeric: true
    });
  return compare(y.core, x.core) || Number(!!x.pre) - Number(!!y.pre) || compare(y.pre, x.pre);
}
/** One entry per chart of each source, versions sorted newest first. */
export function charts(templates: Template[]) {
  const found = new Map<string, Template[]>();
  for (const t of templates) {
    const key = t.spec.sourceName + '/' + t.spec.chart;
    found.set(key, [...(found.get(key) || []), t]);
  }
  return [...found.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, versions]) => ({
    key,
    versions: versions.sort(byVersion)
  }));
}
