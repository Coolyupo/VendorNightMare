// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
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
  verbs: ['get', 'list', 'create', 'update']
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
