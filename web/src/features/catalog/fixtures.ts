import { http, HttpResponse } from 'msw';
import { base } from '../../api/client';
import { releasePath, templatesPath, type Release, type Template } from './resources';
const template = (chart: string, version: string, valuesSchema?: object): Template => ({
  metadata: {
    name: `${chart}-${version.replaceAll('.', '-')}`
  },
  spec: {
    sourceName: 'demo',
    chart,
    version,
    digest: 'a'.repeat(64),
    displayName: chart,
    description: chart + ' chart',
    valuesSchema
  }
});
const schema = (extra = {}) => ({
  type: 'object',
  required: ['color'],
  properties: {
    color: {
      type: 'string',
      enum: ['red', 'blue']
    },
    replicas: {
      type: 'integer',
      default: 1
    },
    service: {
      type: 'object',
      properties: {
        host: {
          type: 'string'
        },
        tls: {
          type: 'boolean'
        }
      }
    },
    tolerations: {
      type: 'array'
    },
    ...extra
  }
});
/** Stateful Catalog API: a chart with a schema (`web`) and one without (`plain`), two projects. */
export function catalogApi() {
  const templates = [template('web', '1.9.0', schema()), template('web', '1.10.0', schema()), template('plain', '1.0.0')];
  const existing = (namespace: string, name: string): Release => ({
    metadata: {
      name,
      namespace,
      generation: 1,
      resourceVersion: '1'
    },
    spec: {
      templateRef: {
        name: 'web-1-9-0'
      },
      values: {
        color: 'red',
        tolerations: [{
          key: 'gpu'
        }]
      },
      paused: false
    },
    status: {
      phase: 'Ready',
      conditions: [{
        type: 'Ready',
        status: 'True',
        reason: 'Deployed',
        observedGeneration: 1
      }]
    }
  });
  const state = {
    templates,
    releases: [existing('team-a', 'shop'), existing('team-b', 'other')],
    writes: [] as { method: string; type: string | null; body: any }[],
    readOnly: false,
    deny: ''
  };
  const url = base + releasePath(':ns').replace('%3A', ':');
  const guard = async (request: Request) => {
    state.writes.push({
      method: request.method,
      type: request.headers.get('content-type'),
      body: await request.clone().json().catch(() => null)
    });
    return state.deny ? HttpResponse.json({
      message: state.deny
    }, {
      status: 403
    }) : undefined;
  };
  const handlers = [http.post(base + '/apis/authorization.k8s.io/v1/selfsubjectrulesreviews', () => HttpResponse.json({
    status: {
      resourceRules: [{
        apiGroups: ['catalog.akuma.io'],
        resources: ['catalogreleases'],
        verbs: state.readOnly ? ['get', 'list'] : ['*']
      }]
    }
  })), http.get(base + templatesPath, () => HttpResponse.json({
    items: state.templates
  })), http.get(url, ({
    params
  }) => HttpResponse.json({
    items: state.releases.filter(r => r.metadata.namespace === params.ns)
  })), http.post(url, async ({
    request
  }) => {
    const denied = await guard(request);
    if (denied) return denied;
    const body = (await request.json()) as Release;
    body.metadata.generation = 1;
    state.releases.push(body);
    return HttpResponse.json(body, {
      status: 201
    });
  }), http.patch(url + '/:name', async ({
    request,
    params
  }) => {
    const denied = await guard(request);
    if (denied) return denied;
    const r = state.releases.find(r => r.metadata.name === params.name)!;
    for (const { op, path, value } of (await request.json()) as any[]) {
      if (op === 'test' && r.metadata.generation !== value) return HttpResponse.json({
        message: 'the release was changed by someone else'
      }, {
        status: 422
      });
      if (op === 'add') Object.assign(r.spec, {
        [path.replace('/spec/', '')]: value
      });
    }
    r.metadata.generation!++;
    return HttpResponse.json(r);
  }), http.delete(url + '/:name', async ({
    request,
    params
  }) => {
    const denied = await guard(request);
    if (denied) return denied;
    state.releases = state.releases.filter(r => r.metadata.name !== params.name);
    return HttpResponse.json({});
  })];
  return {
    state,
    handlers
  };
}
