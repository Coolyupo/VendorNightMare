// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { Console } from './Console';
import { cache, identify } from '../api/client';

it('shows access denied when alice opens the users URL directly', async () => {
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
    history: createMemoryHistory({initialEntries: ['/admin/users']}),
    routeTree: root.addChildren([createRoute({getParentRoute: () => root, path: '$'})])
  });
  try {
    render(<QueryClientProvider client={cache}><RouterProvider router={router} /></QueryClientProvider>);
    expect(await screen.findByText('Access denied')).toBeTruthy();
    const project = await screen.findByRole('combobox', {name: 'Project'});
    expect(await within(project).findByRole('option', {name: 'team-a'})).toBeTruthy();
    expect(screen.queryByRole('link', {name: 'Users'})).toBeNull();
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/users'))).toBe(false);
  } finally { cleanup(); identify(null); vi.unstubAllGlobals(); }
});
