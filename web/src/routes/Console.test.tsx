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

it('opens Overview at the root without fetching workload lists', async () => {
  const fetch = setup('/');
  try {
    expect(await screen.findByRole('heading', { name: 'Overview', level: 1 })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
    expect(fetch.mock.calls.some(([url]) => /\/(pods|deployments)$/.test(url))).toBe(false);
  } finally { reset(); }
});
