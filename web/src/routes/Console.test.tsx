// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { Console } from './Console';
import { cache, identify } from '../api/client';

function setup(pathname: string) {
  const alice = {user: {username: 'alice', groups: []}, csrfToken: 'alice-token'};
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/auth/session')) return Response.json(alice);
    if (url.endsWith('/projects')) return Response.json({items: [{metadata: {name: 'team-a'}}]});
    if (url.endsWith('/me')) return Response.json({preference: {theme: 'system'}});
    if (url.endsWith('/selfsubjectaccessreviews')) return Response.json({status: {allowed: false}});
    if (url.includes('/namespaces/team-a/')) return Response.json({items: []});
    return Response.json({kind: 'APIGroupDiscoveryList', items: []});
  });
  vi.stubGlobal('fetch', fetch);
  const root = createRootRoute({ component: Console });
  const router = createRouter({
    history: createMemoryHistory({initialEntries: [pathname]}),
    routeTree: root.addChildren(['/', '$'].map(path => createRoute({getParentRoute: () => root, path})))
  });
  render(<QueryClientProvider client={cache}><RouterProvider router={router} /></QueryClientProvider>);
  return fetch;
}
function reset() { cleanup(); identify(null); vi.unstubAllGlobals(); }

it('shows access denied when alice opens the users URL directly', async () => {
  const fetch = setup('/admin/users');
  try {
    expect(await screen.findByText('Access denied')).toBeTruthy();
    const project = await screen.findByRole('combobox', {name: 'Project'});
    expect(await within(project).findByRole('option', {name: 'team-a'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Account: alice'}));
    expect(screen.queryByRole('menuitem', {name: 'Users'})).toBeNull();
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/users'))).toBe(false);
  } finally { reset(); }
});

it('opens Overview at the root scoped strictly to the selected project for non-node users', async () => {
  const fetch = setup('/');
  try {
    expect(await screen.findByRole('heading', { name: 'Overview', level: 1 })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
    expect(await screen.findByText('Project: team-a')).toBeTruthy();
    expect(await screen.findByText('No ResourceQuota configured for this project.')).toBeTruthy();
    const urls = fetch.mock.calls.map(([url]) => String(url));
    expect(urls.some(url => url.endsWith('/namespaces/team-a/pods'))).toBe(true);
    expect(urls.some(url => url.endsWith('/namespaces/team-a/deployments'))).toBe(true);
    expect(urls.some(url => url.endsWith('/version'))).toBe(false);
    expect(urls.some(url => url.endsWith('/api/v1/nodes'))).toBe(false);
    expect(urls.some(url => url.endsWith('/api/v1/pods'))).toBe(false);
    expect(urls.some(url => url.endsWith('/api/v1/events'))).toBe(false);
    expect(urls.some(url => /\/namespaces\/(team-b|dev|kube-system|platform-system)\//.test(url))).toBe(false);
  } finally { reset(); }
});

it('opens the Pods subroute without cluster or discovery requests for alice', async () => {
  const fetch = setup('/workloads/pods');
  try {
    expect(await screen.findByRole('heading', { name: 'Workloads', level: 1 })).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Pod table' })).toBeTruthy();
    expect(screen.queryByLabelText('Scope')).toBeNull();
    const paths = fetch.mock.calls.map(([url]) => url);
    expect(paths.some(url => url.endsWith('/namespaces/team-a/pods'))).toBe(true);
    expect(paths.some(url => /\/(pods|events)$/.test(url) && !url.includes('/namespaces/team-a/'))).toBe(false);
    expect(paths.some(url => /\/(api|apis)$/.test(url))).toBe(false);
  } finally { reset(); }
});

it('opens Traffic subroutes scoped to the selected project without discovery requests', async () => {
  const fetch = setup('/traffic/services');
  try {
    expect(await screen.findByRole('heading', { name: 'Traffic', level: 1 })).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Services table' })).toBeTruthy();
    const paths = fetch.mock.calls.map(([url]) => String(url));
    expect(paths.some(url => url.endsWith('/namespaces/team-a/services'))).toBe(true);
    expect(paths.some(url => /\/(api|apis)$/.test(url))).toBe(false);
    expect(paths.some(url => /\/namespaces\/(team-b|dev)\//.test(url))).toBe(false);
  } finally { reset(); }
});

it('blocks excluded Secret direct Explorer URLs without requesting secrets', async () => {
  const fetch = setup('/explorer/core/secrets');
  try {
    expect(await screen.findByRole('heading', { name: 'Explorer', level: 1 })).toBeTruthy();
    expect(await screen.findByText(/not available in Explorer/)).toBeTruthy();
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/secrets'))).toBe(false);
  } finally { reset(); }
});
