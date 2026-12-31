// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { setupServer } from 'msw/node';
import { cache, identify } from '../../api/client';
import { Catalog } from './Catalog';
import { catalogApi } from './fixtures';
import { byVersion } from './resources';
import { fields, validate, write } from './schema';
const server = setupServer();
let state: ReturnType<typeof catalogApi>['state'];
beforeAll(() => server.listen({
  onUnhandledRequest: 'error'
}));
afterAll(() => server.close());
beforeEach(() => {
  const mock = catalogApi();
  state = mock.state;
  server.use(...mock.handlers);
  identify({
    user: {
      username: 'alice',
      groups: []
    },
    csrfToken: 'token'
  });
});
afterEach(() => {
  cleanup();
  identify(null);
  server.resetHandlers();
  vi.unstubAllGlobals();
});
const view = (ns: string) => <QueryClientProvider client={cache}><Catalog key={ns} ns={ns} /></QueryClientProvider>;
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), {
  target: {
    value
  }
});
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', {
  name
}));
const releases = () => screen.getByRole('region', {
  name: 'Releases'
});

it('installs a chart through the schema form', async () => {
  render(view('team-a'));
  await click('Install web');
  type('Release name', 'front');
  expect(screen.getByText('Available only as YAML: tolerations')).toBeTruthy();
  await click('Install');
  expect(await screen.findByText('Required')).toBeTruthy();
  type(/^color/, '1');
  type(/^replicas/, 'many');
  type('service.host', 'example.com');
  await click('Install');
  expect(await screen.findByText('Enter a valid integer')).toBeTruthy();
  expect(state.writes).toEqual([]);
  type(/^replicas/, '3');
  await click('Install');
  expect(await within(releases()).findByText('front')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0].body).toMatchObject({
    kind: 'CatalogRelease',
    metadata: {
      name: 'front',
      namespace: 'team-a'
    },
    spec: {
      templateRef: {
        name: 'web-1-10-0'
      },
      values: {
        color: 'blue',
        replicas: 3,
        service: {
          host: 'example.com'
        }
      },
      paused: false
    }
  });
});

it('installs a chart without a schema through YAML', async () => {
  render(view('team-a'));
  await click('Install plain');
  type('Release name', 'raw');
  type('Values YAML', 'a: [1');
  await click('Install');
  expect(await screen.findByText(/^Invalid YAML/)).toBeTruthy();
  type('Values YAML', '- list');
  await click('Install');
  expect(await screen.findByText(/must be a YAML mapping/)).toBeTruthy();
  expect(state.writes).toEqual([]);
  type('Values YAML', 'a:\n  b: 1\n');
  await click('Install');
  expect(await within(releases()).findByText('raw')).toBeTruthy();
  expect(state.writes[0].body.spec).toMatchObject({
    templateRef: {
      name: 'plain-1-0-0'
    },
    values: {
      a: {
        b: 1
      }
    }
  });
});

it('upgrades version and values, keeping values the form cannot show', async () => {
  render(view('team-a'));
  await click('Upgrade');
  type('Version', 'web-1-10-0');
  type(/^color/, '1');
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', {
    name: 'Upgrade'
  }));
  expect(await within(releases()).findByText('web 1.10.0')).toBeTruthy();
  expect(within(releases()).getByText('Pending')).toBeTruthy();
  expect(state.writes[0]).toMatchObject({
    method: 'PATCH',
    type: 'application/json-patch+json'
  });
  expect(state.releases[0].spec).toEqual({
    templateRef: {
      name: 'web-1-10-0'
    },
    values: {
      color: 'blue',
      tolerations: [{
        key: 'gpu'
      }]
    },
    paused: false
  });
});

it('moves edits between the form and YAML', async () => {
  render(view('team-a'));
  await click('Upgrade');
  type(/^color/, '1');
  await click('Edit as YAML');
  const editor = screen.getByLabelText('Values YAML') as HTMLTextAreaElement;
  expect(editor.value).toContain('color: blue');
  type('Values YAML', 'color: red\nreplicas: 5');
  await click('Use form');
  expect((screen.getByLabelText(/^replicas/) as HTMLInputElement).value).toBe('5');
});

it('deletes a release only after its name is confirmed', async () => {
  render(view('team-a'));
  await click('Delete');
  type('Resource name', 'wrong');
  const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(confirm);
  expect(state.writes).toEqual([]);
  type('Resource name', 'shop');
  fireEvent.click(confirm);
  expect(await screen.findByText('No releases in team-a.')).toBeTruthy();
});

it('keeps projects apart when switching', async () => {
  const { rerender } = render(view('team-a'));
  await click('Upgrade');
  rerender(view('team-b'));
  expect(await within(releases()).findByText('other')).toBeTruthy();
  expect(screen.queryByText('shop')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(view(''));
  expect(await screen.findByText(/No project selected/)).toBeTruthy();
  expect(screen.queryByRole('button', {
    name: /Install/
  })).toBeNull();
});

it('hides actions from read-only users', async () => {
  state.readOnly = true;
  render(view('team-a'));
  expect(await within(releases()).findByText('shop')).toBeTruthy();
  await waitFor(() => expect(cache.getQueryState(['rules', 'team-a'])?.status).toBe('success'));
  await waitFor(() => expect(screen.queryAllByRole('button')).toEqual([]));
});

it('shows server refusals and failed deployments', async () => {
  state.deny = 'catalogreleases is forbidden';
  state.releases[0].status = {
    phase: 'Failed',
    conditions: [{
      type: 'Ready',
      status: 'False',
      reason: 'Forbidden',
      message: 'ClusterRole evil is outside namespace team-a',
      observedGeneration: 1
    }]
  };
  render(view('team-a'));
  expect(await screen.findByText(/ClusterRole evil is outside/)).toBeTruthy();
  expect(screen.getByText('Failed')).toBeTruthy();
  await click('Install plain');
  type('Release name', 'raw');
  await click('Install');
  expect(await screen.findByText('catalogreleases is forbidden')).toBeTruthy();
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('interprets versions and schemas', () => {
  const t = (version: string) => ({
    metadata: {
      name: version
    },
    spec: {
      version
    }
  }) as any;
  expect(['1.9.0', '1.10.0-rc.1', '1.10.0', '1.10.0-rc.2'].map(t).sort(byVersion).map(v => v.spec.version)).toEqual(['1.10.0', '1.10.0-rc.2', '1.10.0-rc.1', '1.9.0']);
  const list = fields({
    properties: {
      optional: {
        properties: {
          inner: {
            type: 'string'
          }
        },
        required: ['inner']
      },
      ref: {
        $ref: '#/x'
      }
    }
  });
  expect(list.unsupported).toEqual(['ref']);
  // A required field of an optional object is not required itself.
  expect(validate(list.fields, {})).toEqual({});
  expect(write({
    a: {
      b: 1
    },
    c: 2
  }, ['a', 'b'], undefined)).toEqual({
    c: 2
  });
});
