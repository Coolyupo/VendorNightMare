// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Resources } from './Resources';
import { cache, identify } from '../api/client';
vi.mock('./Editor', () => ({
  default: ({
    initial,
    change
  }: {
    initial: string;
    change: (v: string) => void;
  }) => <textarea aria-label="Resource YAML" defaultValue={initial} onChange={e => change(e.target.value)} />
}));
const user = {
  group: 'iam.akuma.io',
  version: 'v1alpha1',
  name: 'users',
  kind: 'User',
  namespaced: false,
  verbs: ['get', 'list', 'create', 'update', 'delete']
};
afterEach(() => {
  cleanup();
  identify(null);
  vi.unstubAllGlobals();
});
function setup(create: boolean) {
  identify({
    user: {
      username: 'admin',
      groups: []
    },
    csrfToken: 'token'
  });
  let created = 0,
    changed = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('reviews')) return Response.json({
      status: {
        allowed: true
      }
    });
    if (url.endsWith('/openapi/v3')) return Response.json({
      paths: {}
    });
    if (url.endsWith('passwordchanges')) return ++changed === 1 ? Response.json({
      message: 'Password write failed'
    }, {
      status: 500
    }) : Response.json({});
    if (init.method === 'POST') {
      created++;
      return Response.json({});
    }
    if (init.method === 'PUT') return Response.json({
      message: 'Conflict: newer version'
    }, {
      status: 409
    });
    const o = {
      metadata: {
        name: 'bob',
        resourceVersion: '7'
      },
      spec: {}
    };
    return Response.json(url.endsWith('/bob') ? o : {
      items: create ? [] : [o]
    });
  }));
  render(<QueryClientProvider client={cache}><Resources r={user} ns="" /></QueryClientProvider>);
  return () => [created, changed];
}
it('keeps edited YAML visible after a conflict', async () => {
  setup(false);
  fireEvent.click(await screen.findByText('YAML'));
  const editor = await screen.findByLabelText('Resource YAML');
  fireEvent.change(editor, {
    target: {
      value: 'metadata: {name: bob, resourceVersion: "7"}\nspec: {disabled: true}'
    }
  });
  fireEvent.click(await screen.findByText('Save'));
  await waitFor(() => expect(screen.getAllByText(/Conflict: newer version/).length).toBeGreaterThan(0));
  expect((editor as HTMLTextAreaElement).value).toContain('disabled: true');
});
it('retries only the password step after the User was created', async () => {
  const counts = setup(true);
  fireEvent.click(await screen.findByText('Create User'));
  fireEvent.change(await screen.findByLabelText('Resource YAML'), {
    target: {
      value: 'metadata: {name: bob}'
    }
  });
  fireEvent.click(await screen.findByText('Save'));
  fireEvent.change(await screen.findByPlaceholderText('New password'), {
    target: {
      value: 'fixture'
    }
  });
  fireEvent.click(screen.getByText('Save password'));
  await waitFor(() => expect(screen.getAllByText(/Password write failed/).length).toBeGreaterThan(0));
  fireEvent.click(screen.getByText('Save password'));
  await waitFor(() => expect(counts()).toEqual([1, 2]));
});

it('does not write a deletion until the exact resource name is entered', async () => {
  setup(false);
  const fetch = vi.mocked(globalThis.fetch);
  fireEvent.click(await screen.findByText('Delete'));
  const dialog = within(screen.getByRole('dialog'));
  const input = dialog.getByLabelText('Resource name');
  const confirm = dialog.getByRole('button', { name: 'Delete' }) as HTMLButtonElement;
  fireEvent.change(input, { target: { value: 'Bob' } });
  expect(confirm.disabled).toBe(true);
  fireEvent.click(confirm);
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
  fireEvent.change(input, { target: { value: 'bob' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(fetch.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('opens YAML read-only when the resource cannot be updated', async () => {
  setup(false);
  const fetch = vi.mocked(globalThis.fetch);
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation((input, init) => {
    if (String(input).endsWith('/selfsubjectaccessreviews') && JSON.parse(String(init?.body)).spec.resourceAttributes.verb === 'update') {
      return Promise.resolve(Response.json({ status: { allowed: false } }));
    }
    return original(input, init);
  });
  fireEvent.click(await screen.findByText('YAML'));
  await screen.findByLabelText('Resource YAML');
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
});

it('hides actions unsupported by discovered resource verbs', async () => {
  identify({ user: { username: 'admin', groups: [] }, csrfToken: 'token' });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('rulesreviews')) return Response.json({
      status: { resourceRules: [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }] }
    });
    if (url.endsWith('reviews')) return Response.json({ status: { allowed: true } });
    if (url.endsWith('/openapi/v3')) return Response.json({ paths: {} });
    const o = { metadata: { name: 'item-1', resourceVersion: '1' }, spec: {} };
    return Response.json(url.endsWith('/item-1') ? o : { items: [o] });
  }));
  const readOnly = {
    group: 'demo.io',
    version: 'v1',
    name: 'widgets',
    kind: 'Widget',
    namespaced: true,
    verbs: ['get', 'list']
  };
  render(<QueryClientProvider client={cache}><Resources r={readOnly} ns="team-a" /></QueryClientProvider>);
  expect(await screen.findByText('item-1')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Create Widget' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'YAML' }));
  await screen.findByLabelText('Resource YAML');
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
});
