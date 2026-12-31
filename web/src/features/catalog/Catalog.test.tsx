// @vitest-environment jsdom
import { createContext, useContext, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useRouterState,
} from '@tanstack/react-router';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { cache, identify } from '../../api/client';
import { Catalog } from './Catalog';
import { catalogApi } from './fixtures';
import { byVersion, versionOrder } from './resources';
import { fields, validate, write } from './schema';

const server = setupServer();
let state: ReturnType<typeof catalogApi>['state'];

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  const mock = catalogApi();
  state = mock.state;
  server.use(...mock.handlers);
  identify({ user: { username: 'alice', groups: [] }, csrfToken: 'token' });
});
afterEach(() => {
  cleanup();
  identify(null);
  server.resetHandlers();
  vi.unstubAllGlobals();
});

const NsContext = createContext('');

function CatalogHost() {
  const ns = useContext(NsContext);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return <Catalog key={ns} ns={ns} pathname={pathname} />;
}

function CatalogApp({ ns, initialPath = '/catalog' }: { ns: string; initialPath?: string }) {
  const [router] = useState(() => {
    const root = createRootRoute({ component: CatalogHost });
    return createRouter({
      history: createMemoryHistory({ initialEntries: [initialPath] }),
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: '/' }),
        createRoute({ getParentRoute: () => root, path: '$' }),
      ]),
    });
  });
  return (
    <NsContext.Provider value={ns}>
      <QueryClientProvider client={cache}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </NsContext.Provider>
  );
}

const view = (ns: string, initialPath = '/catalog') => (
  <CatalogApp key={initialPath} ns={ns} initialPath={initialPath} />
);
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const releases = () => screen.getByRole('region', { name: 'Releases' });
const findReleases = () => screen.findByRole('region', { name: 'Releases' });

it('installs a chart through the schema form without fetching chart details', async () => {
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
    metadata: { name: 'front', namespace: 'team-a' },
    spec: {
      templateRef: { name: 'web-1-10-0' },
      values: { color: 'blue', replicas: 3, service: { host: 'example.com' } },
      paused: false,
    },
  });
  expect(state.reads.some((p) => p.includes('catalogchartdetails'))).toBe(false);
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
    templateRef: { name: 'plain-1-0-0' },
    values: { a: { b: 1 } },
  });
});

it('upgrades version and values, keeping values the form cannot show', async () => {
  render(view('team-a'));
  await click('Upgrade');
  type('Version', 'web-1-10-0');
  type(/^color/, '1');
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Upgrade' }));
  expect(await within(releases()).findByText('web 1.10.0')).toBeTruthy();
  expect(within(releases()).getByText('Pending')).toBeTruthy();
  expect(state.writes[0]).toMatchObject({
    method: 'PATCH',
    type: 'application/json-patch+json',
  });
  expect(state.releases[0].spec).toEqual({
    templateRef: { name: 'web-1-10-0' },
    values: { color: 'blue', tolerations: [{ key: 'gpu' }] },
    paused: false,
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
  const confirm = within(screen.getByRole('dialog')).getByRole('button', {
    name: 'Delete',
  }) as HTMLButtonElement;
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
  expect(screen.queryByRole('button', { name: /Install/ })).toBeNull();
});

it('hides actions from read-only users', async () => {
  state.readOnly = true;
  render(view('team-a'));
  expect(await within(await findReleases()).findByText('shop')).toBeTruthy();
  await waitFor(() => expect(cache.getQueryState(['rules', 'team-a'])?.status).toBe('success'));
  await waitFor(() => expect(screen.queryAllByRole('button', { name: /^(Install|Upgrade|Delete|Add source)/ })).toEqual([]));
});

const moreCharts = () => {
  for (let i = 0; i < 8; i++) {
    const plain = state.templates.find((t) => t.spec.chart === 'plain')!;
    state.templates.push({ metadata: { name: `x-${i}` }, spec: { ...plain.spec, chart: `x-${i}`, displayName: `x-${i}`, category: 'Extra' } });
  }
};

it('pages charts for read-only users and returns to page 1 on a filter, page size or project change', async () => {
  state.readOnly = true;
  moreCharts();
  const { rerender } = render(view('team-a'));
  expect(await screen.findByText('Showing 1–8 of 10 charts')).toBeTruthy();
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  next();
  expect(screen.getByText('Showing 9–10 of 10 charts')).toBeTruthy();
  type('Category', 'Extra');
  expect(screen.getByText('Showing 1–8 of 8 charts')).toBeTruthy();
  type('Category', '');
  next();
  type('Per page', '16');
  expect(screen.getByText('Showing 1–10 of 10 charts')).toBeTruthy();
  type('Per page', '8');
  next();
  rerender(view('team-b'));
  expect(await screen.findByText('Showing 1–8 of 10 charts')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Install/ })).toBeNull();
});

it.each([true, false])('gates the source summary by list and the add button by create (create: %s)', async (canCreate) => {
  state.sourceAdmin = true;
  server.use(http.post('*/selfsubjectaccessreviews', async ({ request }) => {
    const body = (await request.clone().json()) as any;
    const { resource, verb } = body.spec.resourceAttributes;
    if (resource === 'catalogsources') return HttpResponse.json({ status: { allowed: verb === 'list' || verb === 'create' && canCreate } });
  }));
  render(view('team-a'));
  expect(await screen.findByText('Synced')).toBeTruthy();
  if (canCreate) {
    await click('Add source');
    expect(screen.getByRole('dialog', { name: 'Add chart source' })).toBeTruthy();
  } else {
    await waitFor(() => expect(cache.getQueryState(['catalog', 'sources-access', 'create'])?.status).toBe('success'));
    expect(screen.queryByRole('button', { name: 'Add source' })).toBeNull();
  }
});

it('shows server refusals and failed deployments', async () => {
  state.deny = 'catalogreleases is forbidden';
  state.releases[0].status = {
    phase: 'Failed',
    conditions: [
      {
        type: 'Ready',
        status: 'False',
        reason: 'Forbidden',
        message: 'ClusterRole evil is outside namespace team-a',
        observedGeneration: 1,
      },
    ],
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

it('interprets controller-equivalent versions and schemas', () => {
  const t = (version: string) => ({ metadata: { name: version }, spec: { version } }) as any;
  expect(
    ['1.9.0', '1.10.0-rc.1', '1.10.0', '1.10.0-rc.2'].map(t).sort(byVersion).map((v) => v.spec.version),
  ).toEqual(['1.10.0', '1.10.0-rc.2', '1.10.0-rc.1', '1.9.0']);
  expect(versionOrder('v1.2', '1.2.0')).toBe(0);
  expect(versionOrder('1.2.0+build1', '1.2.0+build2')).toBe(0);
  expect(versionOrder('1.0.0-1', '1.0.0-alpha')).toBeLessThan(0);
  expect(versionOrder('1.0.0-alpha.2', '1.0.0-alpha.10')).toBeLessThan(0);

  const list = fields({
    properties: {
      optional: { properties: { inner: { type: 'string' } }, required: ['inner'] },
      ref: { $ref: '#/x' },
    },
  });
  expect(list.unsupported).toEqual(['ref']);
  expect(validate(list.fields, {})).toEqual({});
  expect(write({ a: { b: 1 }, c: 2 }, ['a', 'b'], undefined)).toEqual({ c: 2 });
});

it('combines search, source, and category filters, falls back broken icons, and keeps chart details off the list view', async () => {
  const { container } = render(view('team-a'));
  expect(await screen.findByRole('link', { name: 'web' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'plain' })).toBeTruthy();

  // Trigger broken icon error on plain card -> falls back to built-in SVG icon
  const img = container.querySelector('img.catalog-icon-img')!;
  expect(img).toBeTruthy();
  fireEvent.error(img);
  expect(container.querySelectorAll('[data-fallback-icon]').length).toBe(2);

  type('Search charts', 'plain');
  expect(screen.queryByRole('link', { name: 'web' })).toBeNull();
  expect(screen.getByRole('link', { name: 'plain' })).toBeTruthy();

  type('Category', 'Application');
  expect(screen.getByText(/No charts match/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByRole('link', { name: 'web' })).toBeTruthy();

  expect(state.reads.some((p) => p.includes('catalogchartdetails'))).toBe(false);
  expect(state.reads.some((p) => p.includes('catalogsources'))).toBe(false);
});

it('loads chart detail on demand, omits missing maintainers, flags truncated README, handles 404 gracefully, and installs selected version', async () => {
  render(view('team-a', '/catalog/demo/web'));
  expect(await screen.findByRole('heading', { name: 'Web Chart' })).toBeTruthy();
  expect(screen.getByText('Maintainers')).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Default values' }).textContent).toContain(
    'color: red\nreplicas: 1',
  );
  expect(screen.queryByRole('link', { name: 'bad' })).toBeNull();
  expect((window as any).__xss).toBeUndefined();

  // Switch to older version -> shows notice and installs 1.9.0
  type('Version', 'web-1-9-0');
  expect(screen.getByText(/reflect the latest version \(1\.10\.0\)/)).toBeTruthy();
  await click('Install');
  const installDialog = screen.getByRole('dialog');
  expect((within(installDialog).getByLabelText('Version') as HTMLSelectElement).value).toBe(
    'web-1-9-0',
  );
  fireEvent.click(within(installDialog).getByRole('button', { name: 'Close' }));
  cleanup();

  // Chart without maintainers + truncated README + omitted default values
  render(view('team-a', '/catalog/demo/plain'));
  expect(await screen.findByText(/README exceeds 128 KiB and has been truncated/)).toBeTruthy();
  expect(screen.getByText(/Default values were omitted/)).toBeTruthy();
  expect(screen.queryByText('Maintainers')).toBeNull();
  cleanup();

  // Transient 404 on detail keeps version & Install usable
  state.failDetailStatus = 404;
  cache.clear();
  render(view('team-a', '/catalog/demo/web'));
  expect(await screen.findByText(/Chart details are currently unavailable/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Install' })).toBeTruthy();
});

it('blocks non-admin access to Sources without querying catalogsources', async () => {
  state.sourceAdmin = false;
  render(view('team-a', '/catalog/sources'));
  expect(await screen.findByText('Access denied')).toBeTruthy();
  expect(state.reads.some((p) => p.includes('catalogsources'))).toBe(false);
});

it('validates source URLs before submit, preserves extra spec on edit, and checks paginated cross-namespace releases before delete', async () => {
  state.sourceAdmin = true;
  state.paginateAllReleases = true;
  render(view('team-a', '/catalog/sources'));

  expect(await screen.findByRole('rowheader', { name: 'demo' })).toBeTruthy();

  // Invalid URL blocked client-side before POST
  await click('Add source');
  type('Name', 'bad-repo');
  type('Display name', 'Bad');
  type('Repository URL', 'ftp://example.com');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add source' }));
  expect(await screen.findByText(/must start with http:\/\/ or https:\/\//)).toBeTruthy();
  expect(state.writes).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  // Edit preserves syncIntervalSeconds and authSecretRef via merge patch
  await click('Edit');
  type('Display name', 'Updated Demo');
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(state.sources[0].spec.displayName).toBe('Updated Demo'));
  expect(state.sources[0].spec.syncIntervalSeconds).toBe(600);
  expect(state.sources[0].spec.authSecretRef?.name).toBe('repo-auth');

  // Delete dialog lists releases across both pages (team-a/shop & team-b/other), cancel sends no DELETE
  await click('Delete');
  const delDialog = await screen.findByRole('dialog', { name: 'Delete demo' });
  expect(await within(delDialog).findByText('team-a/shop')).toBeTruthy();
  expect(within(delDialog).getByText('team-b/other')).toBeTruthy();
  expect(within(delDialog).getByText(/will not remove Kubernetes resources/)).toBeTruthy();
  const writesBeforeCancel = state.writes.length;
  fireEvent.click(within(delDialog).getByRole('button', { name: 'Cancel' }));
  expect(state.writes.length).toBe(writesBeforeCancel);

  // If release list fails, Delete confirmation is blocked
  state.failAllReleasesList = true;
  await click('Delete');
  const blockedDialog = await screen.findByRole('dialog', { name: 'Delete demo' });
  expect(await within(blockedDialog).findByText(/Deletion is disabled/)).toBeTruthy();
  expect(within(blockedDialog).queryByLabelText('Resource name')).toBeNull();
  fireEvent.click(within(blockedDialog).getByRole('button', { name: 'Cancel' }));

  // Stale UID rejected with 409; valid UID deletes source & shows Source unavailable on Releases
  state.failAllReleasesList = false;
  await click('Delete');
  const confirmDialog = await screen.findByRole('dialog', { name: 'Delete demo' });
  await within(confirmDialog).findByText('team-a/shop');
  state.sources[0].metadata.uid = 'src-demo-replaced';
  fireEvent.change(within(confirmDialog).getByLabelText('Resource name'), { target: { value: 'demo' } });
  fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Delete' }));
  expect(await within(confirmDialog).findByText(/source UID changed/)).toBeTruthy();
  expect(state.sources).toHaveLength(1);

  // Restore UID and delete succeeds
  state.sources[0].metadata.uid = 'src-demo-uid';
  fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(state.sources).toHaveLength(0));
  expect(state.templates).toHaveLength(0);
});
