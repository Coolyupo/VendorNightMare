// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { api, cache, identify, preference, segment } from './client';
import { discover } from './discovery';
import { matches } from '../rbac/Can';
afterEach(() => {
  identify(null);
  vi.unstubAllGlobals();
});
function response(v: unknown, status = 200) {
  return Response.json(v, {
    status
  });
}
const alice = {
  user: {
    username: 'alice',
    groups: []
  },
  csrfToken: 'test-token'
};
it('adds CSRF only to mutations and clears cached data on account change', async () => {
  identify(alice);
  const fetch = vi.fn().mockResolvedValue(response({}));
  vi.stubGlobal('fetch', fetch);
  await api('/api/v1', 'POST', {});
  expect(fetch.mock.calls[0][1].headers['X-CSRF-Token']).toBe('test-token');
  cache.setQueryData(['private'], 1);
  identify(null);
  expect(cache.getQueryData(['private'])).toBeUndefined();
});
it.each([{
  message: 'Kubernetes message'
}, {
  error: 'Gateway error'
}])('preserves error details', async obj => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(obj, 403)));
  await expect(api('/api')).rejects.toMatchObject({
    status: 403,
    message: Object.values(obj)[0]
  });
});
it('merges current preferences before replacement', async () => {
  const f = vi.fn().mockResolvedValueOnce(response({
    preference: {
      theme: 'light',
      pinnedResources: ['pods']
    }
  })).mockResolvedValueOnce(response({}));
  vi.stubGlobal('fetch', f);
  await preference({
    theme: 'dark'
  });
  expect(JSON.parse(f.mock.calls[1][1].body).preference).toEqual({
    theme: 'dark',
    pinnedResources: ['pods']
  });
});
it('falls back independently per discovery group', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    if (init.headers.Accept) return response({}, 406);
    if (url.endsWith('/apis')) return response({
      groups: [{
        versions: [{
          groupVersion: 'demo.io/v1'
        }, {
          groupVersion: 'other/v1'
        }]
      }]
    });
    if (url.endsWith('other/v1')) return response({}, 403);
    return response({
      resources: [{
        name: 'widgets',
        kind: 'Widget',
        verbs: ['list']
      }]
    });
  }));
  const result = await discover();
  expect(result.resources.some(r => r.group === 'demo.io')).toBe(true);
  expect(result.errors).toEqual(['other/v1']);
});
it('matches named resources and wildcard subresources', () => {
  const rule = {
      verbs: ['*'],
      apiGroups: [''],
      resources: ['*/log'],
      resourceNames: ['frontend']
    },
    a = {
      group: '',
      resource: 'pods',
      subresource: 'log',
      verb: 'get',
      name: 'frontend'
    };
  expect(matches(rule, a)).toBe(true);
  expect(matches(rule, {
    ...a,
    name: 'other'
  })).toBe(false);
  expect(matches(rule, {
    ...a,
    subresource: 'exec'
  })).toBe(false);
});
it('retains dots in qualified names', () => {
  expect(segment('widgets.demo.io')).toBe('widgets.demo.io');
  expect(() => segment('..')).toThrow();
});
