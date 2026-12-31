// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountMenu } from './AccountMenu';

afterEach(cleanup);

async function mount(admin: boolean) {
  const onSignOut = vi.fn();
  const root = createRootRoute({ component: () => <>
    <AccountMenu username={admin ? 'admin' : 'dev'} admin={admin} onSignOut={onSignOut} />
    <button>Outside</button>
  </> });
  const router = createRouter({
    history: createMemoryHistory(),
    routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: '/' }), createRoute({ getParentRoute: () => root, path: '$' })])
  });
  render(<RouterProvider router={router} />);
  const account = await screen.findByRole('button', { name: 'Account: ' + (admin ? 'admin' : 'dev') });
  return { account, router, onSignOut, user: userEvent.setup() };
}

it('uses menu order, arrow keys, Home, End, Enter and Escape', async () => {
  const { account, router, user } = await mount(true);
  account.focus();
  await user.keyboard('{ArrowDown}');
  const menu = screen.getAllByRole('menuitem');
  expect(menu.map(item => item.textContent)).toEqual(['Tenants', 'Users', 'Groups', 'Settings', 'Sign out']);
  expect(document.activeElement).toBe(menu[0]);
  await user.keyboard('{End}{ArrowUp}');
  expect(document.activeElement).toBe(menu[3]);
  await user.keyboard('{Home}{ArrowDown}');
  expect(document.activeElement).toBe(menu[1]);
  await user.keyboard('{End}{ArrowUp}{Enter}');
  expect(router.state.location.pathname).toBe('/settings');
  expect(document.activeElement).toBe(account);
  await user.keyboard(' {Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(account);
});

it('limits a project account to Settings and Sign out and dismisses on outside click', async () => {
  const { account, onSignOut, user } = await mount(false);
  await user.click(account);
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Settings', 'Sign out']);
  const outside = screen.getByRole('button', { name: 'Outside' });
  await user.click(outside);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(outside);
  await user.click(account);
  await user.click(screen.getByRole('menuitem', { name: 'Sign out' }));
  expect(onSignOut).toHaveBeenCalledOnce();
});
