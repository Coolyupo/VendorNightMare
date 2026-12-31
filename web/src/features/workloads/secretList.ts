import { useQueries } from '@tanstack/react-query';
import { ApiError, api, base, identify, segment, session } from '../../api/client';
import type { WorkloadObject } from './data';

/** No fallback media type: a server that cannot project must refuse, never return complete Secrets. */
export const secretTableAccept = 'application/json;as=Table;v=v1;g=meta.k8s.io';
export interface SecretRow extends WorkloadObject { type: string; keys: number; age: string }

const collectionPath = (namespace: string) => '/api/v1/namespaces/' + segment(namespace) + '/secrets';
export const secretPath = (namespace: string, name: string) => collectionPath(namespace) + '/' + segment(name);

/** Server and parser messages can quote Secret content, so only the status is shown. */
export function describeSecretError(error: unknown) {
  if (!(error instanceof ApiError)) return 'The request could not be completed.';
  const reasons: Record<number, string> = {
    403: 'Access denied.', 404: 'This Secret no longer exists.', 406: 'The safe list format is not supported by the server.',
    409: 'The Secret already exists or has changed. Reload it before saving.', 422: 'The server rejected the Secret as invalid.'
  };
  return reasons[error.status] ?? `The request failed with status ${error.status}.`;
}

export function parseSecretTable(table: any, namespace: string): SecretRow[] {
  const invalid = () => new Error('The server did not return the safe Secret list format.');
  if (table?.kind !== 'Table' || !String(table.apiVersion).startsWith('meta.k8s.io/') || !Array.isArray(table.columnDefinitions)) throw invalid();
  const [name, type, data, age] = ['Name', 'Type', 'Data', 'Age'].map(column =>
    table.columnDefinitions.findIndex((definition: any) => definition?.name === column));
  if ([name, type, data, age].includes(-1)) throw invalid();
  return (table.rows ?? []).map((row: any) => {
    if (row?.object != null || !Array.isArray(row?.cells) || typeof row.cells[name] !== 'string' || !Number.isFinite(Number(row.cells[data]))) throw invalid();
    return {
      metadata: { name: row.cells[name], namespace },
      type: String(row.cells[type] ?? ''), keys: Number(row.cells[data]), age: String(row.cells[age] ?? '')
    };
  });
}

export async function fetchSecretRows(namespace: string, signal?: AbortSignal): Promise<SecretRow[]> {
  const rows: SecretRow[] = [];
  const seen = new Set<string>();
  let next = '';
  do {
    const query = '?includeObject=None' + (next && '&continue=' + encodeURIComponent(next));
    const table = await api(collectionPath(namespace) + query, 'GET', undefined, { Accept: secretTableAccept }, signal);
    rows.push(...parseSecretTable(table, namespace));
    next = table.metadata?.continue || '';
    if (seen.has(next)) throw new Error('The Secret list could not be completed.');
    seen.add(next);
  } while (next);
  return rows;
}

/** Reads one Secret without leaving the response in the browser's HTTP cache. */
export async function readSecret(namespace: string, name: string, signal?: AbortSignal) {
  const identity = session;
  const response = await fetch(base + secretPath(namespace, name), { credentials: 'same-origin', cache: 'no-store', signal });
  if (identity !== session) throw new Error('Session changed');
  if (response.status === 401 && identity) identify(null);
  if (!response.ok) throw new ApiError(response.status, response.statusText);
  return response.json();
}

/** Rows cannot name their namespace without object metadata, so each namespace is listed on its own. */
export function useSecretList(namespaces: string[], enabled: boolean) {
  const results = useQueries({
    queries: namespaces.map(namespace => ({
      queryKey: ['workloads-secrets', namespace],
      enabled,
      gcTime: 0,
      refetchInterval: 30_000,
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchSecretRows(namespace, signal)
    }))
  });
  const rows: SecretRow[] = [], denied: string[] = [], failed: { namespace: string; message: string }[] = [];
  results.forEach(({ data, error }, i) => {
    if (error instanceof ApiError && error.status === 403) denied.push(namespaces[i]);
    else {
      if (error) failed.push({ namespace: namespaces[i], message: describeSecretError(error) });
      if (data) rows.push(...data);
    }
  });
  return {
    rows, denied, failed,
    pending: !enabled || results.some(result => result.isPending),
    refetch: () => Promise.all(results.map(result => result.refetch()))
  };
}
