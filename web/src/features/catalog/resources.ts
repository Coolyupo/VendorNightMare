import { api, segment } from '../../api/client';

export const group = 'catalog.akuma.io';
export const apiVersion = `${group}/v1alpha1`;
const root = `/apis/${apiVersion}`;

export const templatesPath = `${root}/catalogtemplates`;
export const detailPath = (name: string) => `${root}/catalogchartdetails/${segment(name)}`;
export const sourcesPath = (name?: string) =>
  `${root}/catalogsources` + (name ? '/' + segment(name) : '');
export const allReleasesPath = `${root}/catalogreleases`;
export const releasePath = (ns: string, name?: string) =>
  `${root}/namespaces/${segment(ns)}/catalogreleases` + (name ? '/' + segment(name) : '');

export const MAX_README_BYTES = 128 * 1024;

export type Meta = {
  name: string;
  namespace?: string;
  uid?: string;
  generation?: number;
  resourceVersion?: string;
  creationTimestamp?: string;
  deletionTimestamp?: string;
};

export type Maintainer = {
  name: string;
  email?: string;
  url?: string;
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
    icon?: string;
    appVersion?: string;
    created?: string;
    kubeVersion?: string;
    home?: string;
    sources?: string[];
    maintainers?: Maintainer[];
    detailRef?: string;
    valuesSchema?: Record<string, any>;
  };
};

export type ChartDetail = {
  metadata: Meta;
  spec: {
    sourceName: string;
    chart: string;
    version: string;
    digest: string;
    readme?: string;
    readmeTruncated?: boolean;
    defaultValues?: string;
    defaultValuesOmitted?: boolean;
  };
};

export type Condition = {
  type: string;
  status: string;
  reason: string;
  message?: string;
  observedGeneration?: number;
};

export type CatalogSource = {
  metadata: Meta;
  spec: {
    displayName: string;
    url: string;
    sourceType?: 'helm-repo';
    authSecretRef?: { name: string; namespace: string };
    syncIntervalSeconds?: number;
  };
  status?: {
    lastSyncTime?: string;
    templateCount?: number;
    conditions?: Condition[];
  };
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

export type ChartGroup = {
  key: string;
  sourceName: string;
  chart: string;
  versions: Template[];
};

const ASCII_DIGIT = /^[0-9]+$/;
const IDENTIFIER = /^[0-9A-Za-z-]+$/;

function validIdentifiers(text: string): boolean {
  return text.split('.').every((part) => part.length > 0 && IDENTIFIER.test(part));
}

interface ParsedVersion {
  core: [string, string, string];
  pre: string | null;
}

function parseVersion(raw: string): ParsedVersion | null {
  const stripped = raw.startsWith('v') ? raw.slice(1) : raw;
  const plusIdx = stripped.indexOf('+');
  const precedence = plusIdx >= 0 ? stripped.slice(0, plusIdx) : stripped;
  const build = plusIdx >= 0 ? stripped.slice(plusIdx + 1) : null;

  const dashIdx = precedence.indexOf('-');
  const coreStr = dashIdx >= 0 ? precedence.slice(0, dashIdx) : precedence;
  const pre = dashIdx >= 0 ? precedence.slice(dashIdx + 1) : null;

  if (build !== null && !validIdentifiers(build)) return null;
  if (pre !== null && !validIdentifiers(pre)) return null;

  const parts = coreStr.split('.');
  if (parts.length === 0 || parts.length > 3) return null;
  const core: [string, string, string] = ['0', '0', '0'];
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i] || !ASCII_DIGIT.test(parts[i])) return null;
    core[i] = parts[i];
  }
  return { core, pre };
}

function asciiCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function numberOrder(a: string, b: string): number {
  const normA = a.replace(/^0+/, '');
  const normB = b.replace(/^0+/, '');
  if (normA.length !== normB.length) return normA.length - normB.length;
  return asciiCompare(normA, normB);
}

/**
 * Matches the backend controller's `version_order` comparator (ascending order: negative if a < b).
 */
export function versionOrder(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (pa && pb) {
    for (let i = 0; i < 3; i++) {
      const cmp = numberOrder(pa.core[i], pb.core[i]);
      if (cmp !== 0) return cmp;
    }
    if (pa.pre !== null && pb.pre !== null) {
      const segA = pa.pre.split('.');
      const segB = pb.pre.split('.');
      const len = Math.min(segA.length, segB.length);
      for (let i = 0; i < len; i++) {
        const x = segA[i];
        const y = segB[i];
        const numX = ASCII_DIGIT.test(x);
        const numY = ASCII_DIGIT.test(y);
        let cmp: number;
        if (numX && numY) cmp = numberOrder(x, y);
        else if (numX && !numY) cmp = -1;
        else if (!numX && numY) cmp = 1;
        else cmp = asciiCompare(x, y);
        if (cmp !== 0) return cmp;
      }
      return segA.length - segB.length;
    }
    if (pa.pre === null && pb.pre !== null) return 1;
    if (pa.pre !== null && pb.pre === null) return -1;
    return 0;
  }
  if (pa && !pb) return 1;
  if (!pa && pb) return -1;
  return asciiCompare(a, b);
}

/** Newest first; a pre-release sorts below its release; deterministic tie-breaker. */
export function byVersion(a: Template, b: Template): number {
  return (
    versionOrder(b.spec.version, a.spec.version) ||
    asciiCompare(a.spec.version, b.spec.version) ||
    asciiCompare(a.metadata.name, b.metadata.name)
  );
}

/** One entry per chart of each source, versions sorted newest first. */
export function charts(templates: Template[]): ChartGroup[] {
  const found = new Map<string, Template[]>();
  for (const t of templates) {
    const key = `${t.spec.sourceName}/${t.spec.chart}`;
    const list = found.get(key);
    if (list) list.push(t);
    else found.set(key, [t]);
  }
  return [...found.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, versions]) => {
      const sorted = [...versions].sort(byVersion);
      return {
        key,
        sourceName: sorted[0].spec.sourceName,
        chart: sorted[0].spec.chart,
        versions: sorted,
      };
    });
}

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

/** Returns a sanitized absolute http(s) URL or null if unsafe/invalid. */
export function safeHttpUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHARS.test(trimmed) || trimmed.startsWith('//')) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return null;
    }
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/** Validates a Helm repo URL before submission; returns an error message or null if valid. */
export function validateRepoUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Enter a repository URL.';
  if (CONTROL_CHARS.test(trimmed)) return 'Repository URL cannot contain control characters.';
  if (!/^https?:\/\//i.test(trimmed)) {
    return 'Repository URL must start with http:// or https://.';
  }
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return 'Enter a valid http:// or https:// URL with a host.';
    }
    if (parsed.username || parsed.password) {
      return 'Repository URL cannot include embedded credentials.';
    }
    return null;
  } catch {
    return 'Enter a valid http:// or https:// URL.';
  }
}

export function catalogChartPath(sourceName: string, chart: string): string {
  return `/catalog/${encodeURIComponent(sourceName)}/${encodeURIComponent(chart)}`;
}

export const catalogSourcesPath = '/catalog/sources';

export type ParsedCatalogPath =
  | { kind: 'browse' }
  | { kind: 'sources' }
  | { kind: 'detail'; sourceName: string; chart: string }
  | { kind: 'invalid' };

export function parseCatalogPath(pathname: string): ParsedCatalogPath {
  const clean = pathname.replace(/\/+$/, '');
  if (clean === '/catalog') return { kind: 'browse' };
  if (clean === '/catalog/sources') return { kind: 'sources' };
  if (!clean.startsWith('/catalog/')) return { kind: 'invalid' };
  const parts = clean.slice('/catalog/'.length).split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { kind: 'invalid' };
  try {
    const sourceName = decodeURIComponent(parts[0]);
    const chart = decodeURIComponent(parts[1]);
    segment(sourceName);
    segment(chart);
    return { kind: 'detail', sourceName, chart };
  } catch {
    return { kind: 'invalid' };
  }
}

export type SourcePhase = 'Syncing' | 'Ready' | 'Failed' | 'Pending';

export function describeSourceStatus(source: CatalogSource): {
  phase: SourcePhase;
  label: string;
  message: string;
} {
  const gen = source.metadata.generation;
  const conditions = source.status?.conditions ?? [];
  const matchesGen = (c: Condition | undefined) =>
    Boolean(c && (gen === undefined || c.observedGeneration === undefined || c.observedGeneration === gen));

  const syncing = conditions.find((c) => c.type === 'Syncing');
  const ready = conditions.find((c) => c.type === 'Ready');

  if (matchesGen(syncing) && syncing?.status === 'True') {
    return { phase: 'Syncing', label: 'Syncing', message: syncing.message || '' };
  }
  if (matchesGen(ready) && ready?.status === 'True') {
    return { phase: 'Ready', label: 'Ready', message: ready.message || '' };
  }
  if (matchesGen(ready) && ready?.status === 'False') {
    return {
      phase: 'Failed',
      label: 'Failed',
      message: ready.message || ready.reason || 'Sync failed',
    };
  }
  return { phase: 'Pending', label: 'Waiting for sync', message: '' };
}

export function truncateUtf8Bytes(
  text: string,
  maxBytes = MAX_README_BYTES,
): { text: string; truncated: boolean } {
  const encoder = new TextEncoder();
  if (encoder.encode(text).byteLength <= maxBytes) {
    return { text, truncated: false };
  }
  let bytes = 0;
  let out = '';
  for (const ch of text) {
    const chBytes = encoder.encode(ch).byteLength;
    if (bytes + chBytes > maxBytes) break;
    bytes += chBytes;
    out += ch;
  }
  return { text: out, truncated: true };
}

/** Fetches all pages of a Kubernetes list endpoint following `metadata.continue`. */
export async function listAllPages<T>(path: string, signal?: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let token = '';
  for (let page = 0; page < 100; page++) {
    const url = token ? `${path}?continue=${encodeURIComponent(token)}` : path;
    const res = (await api(url, 'GET', undefined, {}, signal)) as {
      items?: T[];
      metadata?: { continue?: string };
    };
    if (Array.isArray(res?.items)) items.push(...res.items);
    const next = res?.metadata?.continue;
    if (!next) break;
    token = next;
  }
  return items;
}

export function formatTimestamp(raw: string | undefined): string {
  if (!raw) return '—';
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw;
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}Z`;
}
