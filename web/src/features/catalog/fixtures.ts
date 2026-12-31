import { http, HttpResponse } from 'msw';
import { base } from '../../api/client';
import {
  allReleasesPath,
  detailPath,
  releasePath,
  sourcesPath,
  templatesPath,
  type CatalogSource,
  type ChartDetail,
  type Release,
  type Template,
} from './resources';

const template = (
  chart: string,
  version: string,
  valuesSchema?: object,
  extra: Partial<Template['spec']> = {},
): Template => ({
  metadata: {
    name: `${chart}-${version.replaceAll('.', '-')}`,
  },
  spec: {
    sourceName: 'demo',
    chart,
    version,
    digest: 'a'.repeat(64),
    displayName: chart,
    description: chart + ' chart',
    detailRef: `demo-${chart}`,
    valuesSchema,
    ...extra,
  },
});

const schema = (extra = {}) => ({
  type: 'object',
  required: ['color'],
  properties: {
    color: {
      type: 'string',
      enum: ['red', 'blue'],
    },
    replicas: {
      type: 'integer',
      default: 1,
    },
    service: {
      type: 'object',
      properties: {
        host: {
          type: 'string',
        },
        tls: {
          type: 'boolean',
        },
      },
    },
    tolerations: {
      type: 'array',
    },
    ...extra,
  },
});

/** Stateful Catalog API: templates, separated details, sources, and two projects of releases. */
export function catalogApi() {
  const templates: Template[] = [
    template('web', '1.9.0', schema(), {
      appVersion: '2.4.0',
      category: 'Application',
      created: '2026-12-01T10:00:00Z',
      kubeVersion: '>=1.30.0',
      home: 'https://web.example.com',
      sources: ['https://github.com/example/web'],
      maintainers: [{ name: 'Alice', email: 'alice@example.com', url: 'https://example.com/alice' }],
    }),
    template('web', '1.10.0', schema(), {
      appVersion: '2.5.0',
      category: 'Application',
      created: '2026-12-15T10:00:00Z',
      kubeVersion: '>=1.31.0',
      home: 'https://web.example.com',
      sources: ['https://github.com/example/web'],
      maintainers: [{ name: 'Alice', email: 'alice@example.com', url: 'https://example.com/alice' }],
    }),
    template('plain', '1.0.0', undefined, {
      appVersion: '1.0.0',
      category: 'Utilities',
      icon: 'https://broken.example.invalid/icon.png',
    }),
  ];

  const details: Record<string, ChartDetail> = {
    'demo-web': {
      metadata: { name: 'demo-web' },
      spec: {
        sourceName: 'demo',
        chart: 'web',
        version: '1.10.0',
        digest: 'a'.repeat(64),
        readme: '# Web Chart\n\nSafe docs with [site](https://web.example.com) and [bad](javascript:alert(1)).\n\n<script>window.__xss=1</script>',
        defaultValues: 'color: red\nreplicas: 1\n',
      },
    },
    'demo-plain': {
      metadata: { name: 'demo-plain' },
      spec: {
        sourceName: 'demo',
        chart: 'plain',
        version: '1.0.0',
        digest: 'a'.repeat(64),
        readme: '# Plain Chart\n\nMinimal chart.',
        readmeTruncated: true,
        defaultValuesOmitted: true,
      },
    },
  };

  const sources: CatalogSource[] = [
    {
      metadata: { name: 'demo', uid: 'src-demo-uid', generation: 1, resourceVersion: '1' },
      spec: {
        displayName: 'Demo Repo',
        url: 'https://charts.example.com',
        sourceType: 'helm-repo',
        syncIntervalSeconds: 600,
        authSecretRef: { name: 'repo-auth', namespace: 'akuma-credentials' },
      },
      status: {
        lastSyncTime: '2026-12-31T08:00:00Z',
        templateCount: 3,
        conditions: [
          { type: 'Syncing', status: 'False', reason: 'Idle', observedGeneration: 1 },
          { type: 'Ready', status: 'True', reason: 'Synced', observedGeneration: 1 },
        ],
      },
    },
  ];

  const existing = (namespace: string, name: string): Release => ({
    metadata: {
      name,
      namespace,
      generation: 1,
      resourceVersion: '1',
    },
    spec: {
      templateRef: {
        name: 'web-1-9-0',
      },
      values: {
        color: 'red',
        tolerations: [{ key: 'gpu' }],
      },
      paused: false,
    },
    status: {
      phase: 'Ready',
      conditions: [
        {
          type: 'Ready',
          status: 'True',
          reason: 'Deployed',
          observedGeneration: 1,
        },
      ],
    },
  });

  const state = {
    templates,
    details,
    sources,
    releases: [existing('team-a', 'shop'), existing('team-b', 'other')],
    reads: [] as string[],
    writes: [] as { method: string; url: string; type: string | null; body: any }[],
    readOnly: false,
    deny: '',
    sourceAdmin: false,
    allowAllReleasesList: true,
    failAllReleasesList: false,
    paginateAllReleases: false,
    failDetailStatus: 0,
  };

  const url = base + releasePath(':ns').replace('%3A', ':');
  const guard = async (request: Request) => {
    state.writes.push({
      method: request.method,
      url: new URL(request.url).pathname,
      type: request.headers.get('content-type'),
      body: await request.clone().json().catch(() => null),
    });
    return state.deny ? HttpResponse.json({ message: state.deny }, { status: 403 }) : undefined;
  };

  const handlers = [
    http.post(base + '/apis/authorization.k8s.io/v1/selfsubjectrulesreviews', () =>
      HttpResponse.json({
        status: {
          resourceRules: [
            {
              apiGroups: ['catalog.akuma.io'],
              resources: ['catalogreleases'],
              verbs: state.readOnly ? ['get', 'list'] : ['*'],
            },
          ],
        },
      }),
    ),
    http.post(base + '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', async ({ request }) => {
      const body = (await request.json()) as any;
      const attrs = body?.spec?.resourceAttributes ?? {};
      if (attrs.group === 'catalog.akuma.io' && attrs.resource === 'catalogsources') {
        return HttpResponse.json({ status: { allowed: state.sourceAdmin } });
      }
      if (
        attrs.group === 'catalog.akuma.io' &&
        attrs.resource === 'catalogreleases' &&
        !attrs.namespace &&
        attrs.verb === 'list'
      ) {
        return HttpResponse.json({ status: { allowed: state.allowAllReleasesList } });
      }
      return HttpResponse.json({ status: { allowed: false } });
    }),
    http.get(base + templatesPath, ({ request }) => {
      state.reads.push(new URL(request.url).pathname);
      return HttpResponse.json({ items: state.templates });
    }),
    http.get(base + detailPath(':name').replace('%3A', ':'), ({ request, params }) => {
      state.reads.push(new URL(request.url).pathname);
      if (state.failDetailStatus) {
        return HttpResponse.json({ message: 'Detail unavailable' }, { status: state.failDetailStatus });
      }
      const item = state.details[String(params.name)];
      return item
        ? HttpResponse.json(item)
        : HttpResponse.json({ message: 'Not found' }, { status: 404 });
    }),
    http.get(base + sourcesPath(), ({ request }) => {
      state.reads.push(new URL(request.url).pathname);
      if (!state.sourceAdmin) {
        return HttpResponse.json({ message: 'Forbidden' }, { status: 403 });
      }
      return HttpResponse.json({ items: state.sources });
    }),
    http.post(base + sourcesPath(), async ({ request }) => {
      const denied = await guard(request);
      if (denied) return denied;
      const body = (await request.json()) as CatalogSource;
      const created: CatalogSource = {
        ...body,
        metadata: {
          ...body.metadata,
          uid: `src-${body.metadata.name}-uid`,
          generation: 1,
          resourceVersion: '1',
        },
        status: {
          templateCount: 0,
          conditions: [{ type: 'Syncing', status: 'True', reason: 'Syncing', observedGeneration: 1 }],
        },
      };
      state.sources.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch(base + sourcesPath(':name').replace('%3A', ':'), async ({ request, params }) => {
      const denied = await guard(request);
      if (denied) return denied;
      const existingSrc = state.sources.find((s) => s.metadata.name === params.name);
      if (!existingSrc) return HttpResponse.json({ message: 'Not found' }, { status: 404 });
      const patch = (await request.json()) as Partial<CatalogSource>;
      existingSrc.spec = { ...existingSrc.spec, ...patch.spec };
      existingSrc.metadata.generation = (existingSrc.metadata.generation ?? 1) + 1;
      existingSrc.status = {
        ...existingSrc.status,
        conditions: [
          {
            type: 'Syncing',
            status: 'True',
            reason: 'Syncing',
            observedGeneration: existingSrc.metadata.generation,
          },
        ],
      };
      return HttpResponse.json(existingSrc);
    }),
    http.delete(base + sourcesPath(':name').replace('%3A', ':'), async ({ request, params }) => {
      const denied = await guard(request);
      if (denied) return denied;
      const body = (await request.clone().json().catch(() => null)) as any;
      const existingSrc = state.sources.find((s) => s.metadata.name === params.name);
      if (!existingSrc) return HttpResponse.json({ message: 'Not found' }, { status: 404 });
      if (body?.preconditions?.uid && existingSrc.metadata.uid !== body.preconditions.uid) {
        return HttpResponse.json({ message: 'Precondition failed: source UID changed' }, { status: 409 });
      }
      state.sources = state.sources.filter((s) => s.metadata.name !== params.name);
      state.templates = state.templates.filter((t) => t.spec.sourceName !== params.name);
      return HttpResponse.json({});
    }),
    http.get(base + allReleasesPath, ({ request }) => {
      const reqUrl = new URL(request.url);
      state.reads.push(reqUrl.pathname + reqUrl.search);
      if (state.failAllReleasesList) {
        return HttpResponse.json({ message: 'Release list failed' }, { status: 500 });
      }
      if (state.paginateAllReleases) {
        const cont = reqUrl.searchParams.get('continue');
        if (!cont) {
          return HttpResponse.json({
            metadata: { continue: 'page-2' },
            items: state.releases.slice(0, 1),
          });
        }
        return HttpResponse.json({ items: state.releases.slice(1) });
      }
      return HttpResponse.json({ items: state.releases });
    }),
    http.get(url, ({ request, params }) => {
      state.reads.push(new URL(request.url).pathname);
      return HttpResponse.json({
        items: state.releases.filter((r) => r.metadata.namespace === params.ns),
      });
    }),
    http.post(url, async ({ request }) => {
      const denied = await guard(request);
      if (denied) return denied;
      const body = (await request.json()) as Release;
      body.metadata.generation = 1;
      state.releases.push(body);
      return HttpResponse.json(body, { status: 201 });
    }),
    http.patch(url + '/:name', async ({ request, params }) => {
      const denied = await guard(request);
      if (denied) return denied;
      const r = state.releases.find((rel) => rel.metadata.name === params.name)!;
      for (const { op, path, value } of (await request.json()) as any[]) {
        if (op === 'test' && r.metadata.generation !== value) {
          return HttpResponse.json({ message: 'the release was changed by someone else' }, { status: 422 });
        }
        if (op === 'add') {
          Object.assign(r.spec, { [path.replace('/spec/', '')]: value });
        }
      }
      r.metadata.generation!++;
      return HttpResponse.json(r);
    }),
    http.delete(url + '/:name', async ({ request, params }) => {
      const denied = await guard(request);
      if (denied) return denied;
      state.releases = state.releases.filter((r) => r.metadata.name !== params.name);
      return HttpResponse.json({});
    }),
  ];

  return { state, handlers };
}
