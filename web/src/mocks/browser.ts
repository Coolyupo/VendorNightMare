import { http, HttpResponse, ws } from 'msw';
import { setupWorker } from 'msw/browser';
import { base, me, projects, passwords } from '../api/client';
import type { Resource } from '../api/discovery';
import { matches, type Access } from '../rbac/Can';
import { collection, prefix } from '../api/discovery';
const resources: Resource[] = [['', 'pods', 'Pod', true], ['apps', 'deployments', 'Deployment', true], ['demo.io', 'widgets', 'Widget', true], ['tenancy.akuma.io', 'tenants', 'Tenant', false], ['iam.akuma.io', 'users', 'User', false], ['iam.akuma.io', 'groups', 'Group', false], ['catalog.akuma.io', 'catalogtemplates', 'CatalogTemplate', false], ['catalog.akuma.io', 'catalogreleases', 'CatalogRelease', true]].map(([g, n, k, ns]) => ({
  group: String(g),
  version: String(g).endsWith('akuma.io') ? 'v1alpha1' : 'v1',
  name: String(n),
  kind: String(k),
  namespaced: Boolean(ns),
  verbs: ['get', 'list', 'watch', 'update', 'create', 'delete', 'patch']
}));
const objects = new Map<string, any>();
const teams = ['team-a', 'team-b', 'dev'];
const credentials = new Map([['admin', 'admin'], ['alice', 'alice'], ['dev', 'dev']]);
let rv = 1;
const watchers = new Set<(path: string, event: any) => void>();
const json = (v: any, status = 200) => HttpResponse.json(v, {
  status
});
const fail = (code: number, message: string) => json({
  kind: 'Status',
  code,
  message
}, code);
const sampleNames: Record<string, string[]> = {
  users: [...credentials.keys()],
  deployments: ['frontend'],
  pods: ['frontend-0'],
  tenants: ['team-a'],
  widgets: ['sample'],
  groups: ['developers'],
  catalogtemplates: ['demo-1']
};
for (const r of resources) for (const ns of r.namespaced ? teams : ['']) for (const name of sampleNames[r.name] ?? []) {
  objects.set(collection(r, ns) + '/' + name, {
    kind: r.kind,
    apiVersion: [r.group, r.version].filter(Boolean).join('/'),
    metadata: {
      name,
      ...(ns ? {
        namespace: ns
      } : {}),
      resourceVersion: String(rv),
      generation: 1
    },
    spec: r.name === 'pods' ? {
      containers: [{
        name: 'app'
      }]
    } : r.name === 'deployments' ? {
      replicas: 2
    } : r.name === 'catalogtemplates' ? {
      displayName: 'Demo',
      chart: 'demo',
      version: '1.0.0',
      sourceName: 'local',
      digest: 'mock-demo',
      description: 'Example chart for the mock Console.'
    } : {},
    status: {
      phase: 'Running',
      updatedReplicas: 2,
      availableReplicas: 2,
      observedGeneration: 1
    }
  });
}
function current() {
  return sessionStorage.getItem('mock.user');
}
function identity(user: string) {
  return {
    user: {
      username: user,
      groups: user === 'admin' ? ['akuma:admins'] : user === 'dev' ? ['akuma:dev-admin'] : ['akuma:team-a-dev']
    },
    csrfToken: sessionStorage.getItem('mock.token')
  };
}
function accessibleProjects(user: string) {
  return user === 'admin' ? teams : user === 'dev' ? ['dev'] : user === 'alice' ? ['team-a'] : [];
}
const readVerbs = ['get', 'list', 'watch'];
function rules(user: string, namespace?: string) {
  if (user === 'admin') return [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }];
  if (!namespace) return [{ apiGroups: ['catalog.akuma.io'], resources: ['catalogtemplates'], verbs: readVerbs }];
  if (!accessibleProjects(user).includes(namespace)) return [];
  return resources.filter(r => r.namespaced).map(r => ({
    apiGroups: [r.group],
    resources: r.name === 'pods' ? ['pods', 'pods/log', ...(user === 'dev' ? ['pods/exec'] : [])]
      : r.name === 'deployments' && user === 'dev' ? ['deployments', 'deployments/scale'] : [r.name],
    verbs: user === 'dev' ? r.verbs : readVerbs
  }));
}
function allowed(user: string, access: Access) {
  return rules(user, access.namespace).some(rule => matches(rule, access));
}
function target(path: string) {
  const namespace = path.match(/\/namespaces\/([^/]+)/)?.[1];
  for (const r of resources) {
    if (r.namespaced && !namespace) continue;
    const p = collection(r, namespace ?? '');
    if (path !== p && !path.startsWith(p + '/')) continue;
    const [, name, subresource] = path.slice(p.length).split('/');
    return { r, p, group: r.group, resource: r.name, namespace: r.namespaced ? namespace : undefined, name, subresource };
  }
}
const attempts = new Map<string, {
  count: number;
  since: number;
}>();
export const handlers = [http.all('/auth/:op', async ({
  request,
  params
}) => {
  const user = current();
  if (params.op === 'login') {
    const b = (await request.json()) as any;
    const attempt = attempts.get(b.username);
    if (attempt && Date.now() - attempt.since < 30000 && attempt.count >= 5) return HttpResponse.json({
      error: 'Too many attempts'
    }, {
      status: 429,
      headers: {
        'Retry-After': '30'
      }
    });
    if (!credentials.has(b.username) || credentials.get(b.username) !== b.password) {
      const recent = attempt && Date.now() - attempt.since < 30000 ? attempt : {
        count: 0,
        since: Date.now()
      };
      recent.count++;
      attempts.set(b.username, recent);
      return fail(401, 'Invalid username or password');
    }
    attempts.delete(b.username);
    sessionStorage.setItem('mock.user', b.username);
    sessionStorage.setItem('mock.token', crypto.randomUUID());
    return json(identity(b.username));
  }
  if (!user) return fail(401, 'Sign in required');
  if (params.op === 'logout') {
    if (request.headers.get('X-CSRF-Token') !== identity(user).csrfToken) return fail(403, 'CSRF token required');
    sessionStorage.removeItem('mock.user');
    sessionStorage.removeItem('mock.token');
    return json({});
  }
  return json(identity(user));
}), http.all(base + '/*', async ({
  request
}) => {
  const url = new URL(request.url),
    path = url.pathname.slice(base.length),
    method = request.method,
    user = current();
  if (!user) return fail(401, 'Sign in required');
  if (method !== 'GET' && request.headers.get('X-CSRF-Token') !== identity(user).csrfToken) return fail(403, 'CSRF token required');
  const body = method === 'GET' ? {} : (await request.clone().json().catch(() => ({}))) as any;
  if (path === projects) return json({
    items: accessibleProjects(user).map(name => ({
      metadata: {
        name
      }
    }))
  });
  if (path === me) {
    const key = 'mock.preference.' + user;
    if (method === 'PUT') {
      const theme = localStorage.getItem(key) === null ? 'dark' : 'system';
      localStorage.setItem(key, JSON.stringify({ theme, ...body.preference }));
    }
    return json({
      username: user,
      preference: JSON.parse(localStorage.getItem(key) || '{"theme":"dark"}')
    });
  }
  if (path === passwords) {
    const s = body.spec;
    if (s.username === user ? credentials.get(user) !== s.currentPassword : user !== 'admin') return fail(403, 'Password change denied');
    credentials.set(s.username, s.newPassword);
    return json({
      status: 'Success'
    }, 201);
  }
  if (path.endsWith('/selfsubjectaccessreviews')) return json({
    status: {
      allowed: allowed(user, body.spec.resourceAttributes)
    }
  });
  if (path.endsWith('/selfsubjectrulesreviews')) return json({
    status: {
      resourceRules: rules(user, body.spec.namespace)
    }
  });
  if (path === '/apis' || path === '/api') {
    const groups = [...new Set(resources.filter(r => !!r.group === (path === '/apis')).map(r => r.group))];
    if (request.headers.get('accept')?.includes('APIGroupDiscoveryList')) return json({
      kind: 'APIGroupDiscoveryList',
      items: groups.map(group => ({
        metadata: {
          name: group
        },
        versions: [{
          version: resources.find(r => r.group === group)!.version,
          resources: resources.filter(r => r.group === group).map(r => ({
            resource: r.name,
            responseKind: {
              kind: r.kind
            },
            scope: r.namespaced ? 'Namespaced' : 'Cluster',
            verbs: r.verbs
          }))
        }]
      }))
    });
    return json({
      groups: groups.map(g => ({
        versions: [{
          groupVersion: g + '/' + resources.find(r => r.group === g)!.version
        }]
      })),
      versions: ['v1']
    });
  }
  const group = resources.filter(r => prefix(r) === path);
  if (group.length) return json({
    resources: group
  });
  if (path === '/openapi/v3') return json({
    paths: Object.fromEntries(resources.map(r => [prefix(r).slice(1), {
      serverRelativeURL: '/openapi/v3' + prefix(r)
    }]))
  });
  if (path.startsWith('/openapi/v3/')) return json({
    openapi: '3.0.0',
    paths: {}
  });
  const match = target(path);
  if (match) {
    const { r, p, name, subresource: sub } = match;
    const verb = method === 'GET' ? (name ? 'get' : 'list') : ({ POST: 'create', PUT: 'update', PATCH: 'patch', DELETE: 'delete' } as Record<string, string>)[method];
    if (!verb || !allowed(user, { ...match, verb })) return fail(403, 'Access denied');
    if (sub === 'log') {
      let timer: ReturnType<typeof setInterval>;
      const stream = new ReadableStream({
        start(c) {
          const tick = () => c.enqueue(new TextEncoder().encode(new Date().toISOString() + ' Request completed\n'));
          tick();
          timer = setInterval(tick, 750);
          request.signal.addEventListener('abort', () => clearInterval(timer));
        },
        cancel() {
          clearInterval(timer);
        }
      });
      return new HttpResponse(stream);
    }
    const key = p + '/' + (name || body.metadata?.name),
      existing = objects.get(key);
    if (method === 'GET' && !name) {
      const items = [...objects.entries()].filter(([k]) => k.startsWith(p + '/')).map(([, o]) => o);
      return json(request.headers.get('accept')?.includes('as=Table') ? {
        kind: 'Table',
        metadata: {
          resourceVersion: String(rv)
        },
        columnDefinitions: [{
          name: 'Name'
        }, {
          name: 'Version'
        }],
        rows: items.map(o => ({
          cells: [o.metadata.name, o.metadata.resourceVersion],
          object: o
        }))
      } : {
        items,
        metadata: {
          resourceVersion: String(rv)
        }
      });
    }
    if (method === 'GET') return existing ? json(existing) : fail(404, 'Not found');
    if (method === 'POST' && existing || method === 'PUT' && existing?.metadata.resourceVersion !== body.metadata?.resourceVersion) return fail(409, 'Conflict: reload the object before saving');
    if (method !== 'POST' && !existing) return fail(404, 'Not found');
    if (method === 'POST' && !/^[a-z0-9][-a-z0-9.]*$/.test(body.metadata?.name || '')) return fail(422, 'Invalid name');
    const obj = method === 'DELETE' ? existing : method === 'PATCH' ? {
      ...existing,
      spec: {
        ...existing.spec,
        ...body.spec
      }
    } : body;
    obj.metadata.resourceVersion = String(++rv);
    if (method === 'DELETE') {
      objects.delete(key);
      if (r.name === 'users') credentials.delete(name);
    } else objects.set(key, obj);
    watchers.forEach(fn => fn(p, {
      type: method === 'DELETE' ? 'DELETED' : method === 'POST' ? 'ADDED' : 'MODIFIED',
      object: obj
    }));
    return json(obj, method === 'POST' ? 201 : 200);
  }
  return fail(404, 'Unknown resource');
}), ws.link(location.origin.replace(/^http/, 'ws') + '/ws/watch').addEventListener('connection', ({
  client
}) => {
  const subs = new Map<string, string>();
  client.addEventListener('message', e => {
    const m = JSON.parse(String(e.data));
    if (m.action === 'unsubscribe') {
      subs.delete(m.id);
      return;
    }
    const user = current();
    if (!user) {
      client.close(1008);
      return;
    }
    const resource = target(m.path);
    if (!resource || resource.name || !allowed(user, { ...resource, verb: 'watch' })) {
      client.send(JSON.stringify({
        id: m.id,
        event: {
          type: 'ERROR',
          object: {
            code: 403,
            message: 'Access denied'
          }
        }
      }));
      return;
    }
    if (m.resourceVersion && Number(m.resourceVersion) < rv) {
      client.send(JSON.stringify({
        id: m.id,
        event: {
          type: 'ERROR',
          object: {
            code: 410
          }
        }
      }));
      return;
    }
    subs.set(m.id, m.path);
  });
  const notify = (path: string, event: any) => {
    for (const [id, p] of subs) if (path === p) client.send(JSON.stringify({
      id,
      event
    }));
  };
  watchers.add(notify);
  client.addEventListener('close', () => watchers.delete(notify));
}), ws.link(location.origin.replace(/^http/, 'ws') + base + '/*/exec').addEventListener('connection', ({
  client
}) => {
  const user = current();
  const resource = target(new URL(client.url).pathname.slice(base.length));
  if (!user || !resource || resource.resource !== 'pods' || resource.subresource !== 'exec' || !allowed(user, { ...resource, verb: 'create' })) {
    client.close(1008);
    return;
  }
  let line = '';
  client.send(Uint8Array.from([1, ...new TextEncoder().encode('Mock terminal\r\n$ ')]));
  client.addEventListener('message', async e => {
    const bytes = new Uint8Array(e.data instanceof Blob ? await e.data.arrayBuffer() : e.data as ArrayBuffer);
    if (bytes[0] === 0) {
      const input = new TextDecoder().decode(bytes.slice(1));
      let output = '';
      for (const key of input) {
        if (key === '\r' || key === '\n') {
          const command = line.trim();
          output += '\r\n' + (command.startsWith('echo ') ? command.slice(5) : command === 'pwd' ? '/app' : command ? 'Command unavailable in mock terminal' : '') + '\r\n$ ';
          line = '';
        } else {
          line += key;
          output += key;
        }
      }
      client.send(Uint8Array.from([1, ...new TextEncoder().encode(output)]));
    }
  });
})];
export async function start() {
  await setupWorker(...handlers).start({
    onUnhandledRequest: 'bypass'
  });
}
