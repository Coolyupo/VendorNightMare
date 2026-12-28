import { QueryClient } from '@tanstack/react-query';
export const cache = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false
    }
  }
});
export const base = '/k8s/clusters/local';
export const me = '/apis/console.api.akuma.io/v1alpha1/me',
  projects = '/apis/tenancy.api.akuma.io/v1alpha1/projects',
  passwords = '/apis/iam.api.akuma.io/v1alpha1/passwordchanges';
export type Session = {
  user: {
    username: string;
    groups: string[];
  };
  csrfToken: string;
};
export let session: Session | null = null;
export function identify(next: Session | null) {
  session = next;
  cache.clear();
  window.dispatchEvent(new Event('identity'));
}
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
export async function request(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) {
  const identity = session;
  const response = await fetch((path.startsWith('/auth/') ? '' : base) + path, {
    method,
    credentials: 'same-origin',
    signal,
    headers: {
      ...(body === undefined ? {} : {
        'Content-Type': 'application/json'
      }),
      ...(method !== 'GET' && identity ? {
        'X-CSRF-Token': identity.csrfToken
      } : {}),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (identity !== session) throw new Error('Session changed');
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    if (response.status === 401 && identity) identify(null);
    throw new ApiError(response.status, response.status === 429 ? 'Too many attempts. Try again ' + (response.headers.get('Retry-After') || 'later') + '.' : error.message || error.error || response.statusText);
  }
  return response;
}
export async function api(...args: Parameters<typeof request>) {
  const r = await request(...args);
  return r.status === 204 ? null : r.json();
}
export function segment(value: string) {
  if (!value || value === '.' || value === '..' || /[/%]/.test(value)) throw new Error('Invalid resource name');
  return encodeURIComponent(value);
}
export async function preference(change: object) {
  const current = await api(me);
  return api(me, 'PUT', {
    preference: {
      ...current.preference,
      ...change
    }
  });
}
export function password(username: string, newPassword: string, currentPassword?: string) {
  return api(passwords, 'POST', {
    apiVersion: 'iam.api.akuma.io/v1alpha1',
    kind: 'PasswordChange',
    spec: {
      username,
      newPassword,
      currentPassword
    }
  });
}
