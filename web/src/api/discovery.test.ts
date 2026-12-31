// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discover } from './discovery';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('discover preferred version deduplication', () => {
  it('keeps the preferred version in aggregated discovery even when not alphabetical and falls back when missing', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/api')) {
        return Response.json({
          kind: 'APIGroupDiscoveryList',
          items: [{
            metadata: { name: '' },
            versions: [{
              version: 'v1',
              resources: [
                { resource: 'events', responseKind: { kind: 'Event' }, scope: 'Namespaced', verbs: ['get', 'list'] },
                { resource: 'pods/status', responseKind: { kind: 'Pod' }, scope: 'Namespaced', verbs: ['get', 'list'] }
              ]
            }]
          }]
        });
      }
      return Response.json({
        kind: 'APIGroupDiscoveryList',
        items: [{
          metadata: { name: 'demo.io' },
          versions: [
            {
              // Preferred version listed first (v2beta1 before v1alpha1, non-alphabetical)
              version: 'v2beta1',
              resources: [
                { resource: 'widgets', responseKind: { kind: 'Widget' }, scope: 'Namespaced', verbs: ['get', 'list', 'create'] },
                { resource: 'hidden', responseKind: { kind: 'Hidden' }, scope: 'Namespaced', verbs: ['get'] }
              ]
            },
            {
              version: 'v1',
              resources: [
                { resource: 'widgets', responseKind: { kind: 'Widget' }, scope: 'Namespaced', verbs: ['get', 'list'] },
                { resource: 'hidden', responseKind: { kind: 'Hidden' }, scope: 'Namespaced', verbs: ['get', 'list'] },
                { resource: 'gadgets', responseKind: { kind: 'Gadget' }, scope: 'Cluster', verbs: ['list'] }
              ]
            }
          ]
        }]
      });
    }));

    const result = await discover();
    expect(result.errors).toEqual([]);
    const widgets = result.resources.filter(r => r.group === 'demo.io' && r.name === 'widgets');
    expect(widgets).toHaveLength(1);
    expect(widgets[0].version).toBe('v2beta1');

    // Preferred version lacked 'list' on hidden, so fallback v1 is selected
    const hidden = result.resources.find(r => r.group === 'demo.io' && r.name === 'hidden');
    expect(hidden?.version).toBe('v1');

    // Resource only in secondary version is included
    const gadgets = result.resources.find(r => r.group === 'demo.io' && r.name === 'gadgets');
    expect(gadgets?.version).toBe('v1');

    // Subresources excluded
    expect(result.resources.some(r => r.name.includes('/'))).toBe(false);
  });

  it('uses preferredVersion first in legacy discovery and falls back to remaining versions', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const accept = (init?.headers as Record<string, string> | undefined)?.Accept ?? '';
      if (accept.includes('APIGroupDiscoveryList')) {
        return Response.json({ message: 'Not acceptable' }, { status: 406 });
      }
      if (url.endsWith('/api/v1')) {
        return Response.json({
          resources: [{ name: 'events', kind: 'Event', namespaced: true, verbs: ['list'] }]
        });
      }
      if (url.endsWith('/apis')) {
        return Response.json({
          groups: [{
            name: 'demo.io',
            preferredVersion: { groupVersion: 'demo.io/v2' },
            versions: [
              { groupVersion: 'demo.io/v1alpha1' },
              { groupVersion: 'demo.io/v2' },
              { groupVersion: 'demo.io/v1beta1' }
            ]
          }]
        });
      }
      if (url.endsWith('/apis/demo.io/v2')) {
        return Response.json({
          resources: [{ name: 'widgets', kind: 'Widget', namespaced: true, verbs: ['get', 'list'] }]
        });
      }
      if (url.endsWith('/apis/demo.io/v1alpha1')) {
        return Response.json({
          resources: [
            { name: 'widgets', kind: 'Widget', namespaced: true, verbs: ['get', 'list'] },
            { name: 'legacy', kind: 'Legacy', namespaced: true, verbs: ['list'] }
          ]
        });
      }
      if (url.endsWith('/apis/demo.io/v1beta1')) {
        return Response.json({
          resources: [{ name: 'widgets', kind: 'Widget', namespaced: true, verbs: ['list'] }]
        });
      }
      return Response.json({ resources: [] });
    }));

    const result = await discover();
    expect(result.errors).toEqual([]);
    const widgets = result.resources.filter(r => r.group === 'demo.io' && r.name === 'widgets');
    expect(widgets).toHaveLength(1);
    expect(widgets[0].version).toBe('v2');
    expect(result.resources.find(r => r.name === 'legacy')?.version).toBe('v1alpha1');
  });
});
