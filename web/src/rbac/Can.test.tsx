// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Can, useWorkloadAccess } from './Can';
import { cache } from '../api/client';
it('keeps operations available for incomplete namespace rules', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    status: {
      incomplete: true,
      resourceRules: []
    }
  })));
  try {
    render(<QueryClientProvider client={cache}><Can access={{
        group: '',
        resource: 'pods',
        subresource: 'log',
        namespace: 'team-a',
        verb: 'get'
      }}>Logs</Can></QueryClientProvider>);
    expect(await screen.findByText('Logs')).toBeTruthy();
  } finally {
    cleanup();
    cache.clear();
    vi.unstubAllGlobals();
  }
});

function ClusterOperation({ namespace }: { namespace: string }) {
  const allowed = useWorkloadAccess({ group: 'apps', resource: 'deployments', verb: 'patch', subresource: 'scale', namespace, name: 'same' }, true);
  return allowed && <span>{namespace} permitted</span>;
}

it.each([true, false])('uses global Scale grants first and falls back on failure (%s)', async global => {
  const fetch = vi.fn(async (url: string) => url.endsWith('selfsubjectaccessreviews')
    ? global ? Response.json({ status: { allowed: true } }) : Response.json({}, { status: 503 })
    : Response.json({ status: { resourceRules: [{ apiGroups: ['apps'], verbs: ['patch'], resources: ['deployments/scale'] }] } }));
  vi.stubGlobal('fetch', fetch);
  try {
    render(<QueryClientProvider client={cache}><ClusterOperation namespace="a" /><ClusterOperation namespace="b" /></QueryClientProvider>);
    await screen.findByText('a permitted');
    await screen.findByText('b permitted');
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('selfsubjectaccessreviews'))).toHaveLength(1);
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('selfsubjectrulesreviews'))).toHaveLength(global ? 0 : 2);
  } finally { cleanup(); cache.clear(); vi.unstubAllGlobals(); }
});
