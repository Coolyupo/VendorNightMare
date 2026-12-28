import { useState, useEffect, useSyncExternalStore } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { session, identify, api, projects, preference, me, password } from '../api/client';
import { discover } from '../api/discovery';
import { Resources } from '../features/Resources';
import { Catalog } from '../features/catalog/Catalog';
import { Sidebar, pages, route } from '../layouts/Sidebar';
import { useAllowed } from '../rbac/Can';
const listen = (fn: () => void) => {
  window.addEventListener('identity', fn);
  return () => window.removeEventListener('identity', fn);
};
export function Console() {
  const identity = useSyncExternalStore(listen, () => session);
  const [loading, load] = useState(true),
    [err, error] = useState('');
  useEffect(() => {
    api('/auth/session').then(identify).catch(() => {}).finally(() => load(false));
  }, []);
  if (loading) return <main>Connecting…</main>;
  if (!identity) return <main className="login"><form onSubmit={async e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      try {
        identify(await api('/auth/login', 'POST', Object.fromEntries(data)));
        error('');
      } catch (e) {
        error(String(e));
      }
    }}><strong>◈ &nbsp; Akuma</strong><h1>Cluster sign in</h1><label>Username<input name="username" autoComplete="username" required /></label><label>Password<input name="password" autoComplete="current-password" type="password" required /></label><button>Sign in</button><p role="alert">{err}</p></form></main>;
  return <Workspace key={identity.csrfToken} />;
}
function Workspace() {
  const pathname = useRouterState({
      select: s => s.location.pathname
    }),
    page = pages.find(p => route(p) === pathname) || (pathname === '/' ? 'Workloads' : 'Unknown page');
  const [ns, choose] = useState(''),
    [selected, select] = useState(''),
    [err, error] = useState(''),
    [notice, setNotice] = useState('');
  const list = useQuery({
    queryKey: ['projects'],
    queryFn: () => api(projects),
    refetchInterval: 30000,
    refetchOnWindowFocus: 'always'
  });
  const profile = useQuery({
    queryKey: ['me'],
    queryFn: () => api(me)
  });
  const discovery = useQuery({
    queryKey: ['discovery'],
    queryFn: discover
  });
  const names: string[] = list.data?.items.map((p: any) => p.metadata.name) || [];
  const namespace = names.includes(ns) ? ns : names.includes(profile.data?.preference?.defaultNamespace) ? profile.data.preference.defaultNamespace : names[0];
  const refreshProjects = list.refetch;
  useEffect(() => {
    const refresh = () => {
      void refreshProjects();
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refreshProjects]);
  const admin = useAllowed({
    verb: 'list',
    group: 'iam.akuma.io',
    resource: 'users'
  });
  const adminPage = pathname.startsWith('/admin/');
  const options = (discovery.data?.resources || []).filter(r => page === 'Explorer' || (page === 'Workloads' ? ['apps/deployments', '/pods'].includes(r.group + '/' + r.name) : r.name === page.toLowerCase() && r.group === (page === 'Tenants' ? 'tenancy.akuma.io' : 'iam.akuma.io')));
  const id = (r: typeof options[number]) => [r.group, r.version, r.name].join('/');
  const resource = options.find(r => id(r) === selected) || options[0];
  async function act(fn: () => Promise<unknown>) {
    try {
      error('');
      setNotice('');
      await fn();
    } catch (e) {
      error(String(e));
    }
  }
  return <div className="shell" data-theme={profile.data?.preference?.theme}><Sidebar admin={admin} active={page} /><main><header className="top"><span>Local cluster</span><div>{session?.user.username} <button onClick={() => act(async () => {
            await api('/auth/logout', 'POST');
            identify(null);
          })}>Sign out</button></div></header><header><h1>{page}</h1><div><label htmlFor="project-select">Project</label> <select id="project-select" value={namespace || ''} onChange={e => choose(e.target.value)}>{names.map(n => <option key={n}>{n}</option>)}</select></div></header>{(err || list.error || discovery.error || profile.error) && <p role="alert">{err || String(list.error || discovery.error || profile.error)}</p>}{!!discovery.data?.errors.length && <p>Discovery unavailable for {discovery.data.errors.join(', ')}</p>}
 {adminPage && !admin ? <section>Access denied</section> : page === 'Catalog' ? <Catalog key={namespace} ns={namespace || ''} /> : page === 'Settings' ? <section><h2>Preferences</h2><label htmlFor="theme-select">Theme</label> <select id="theme-select" value={profile.data?.preference.theme || 'system'} onChange={e => act(async () => {
            await preference({
              theme: e.target.value
            });
            await profile.refetch();
          })}>{['system', 'light', 'dark'].map(v => <option key={v}>{v}</option>)}</select><h2>Change password</h2><form onSubmit={e => {
          e.preventDefault();
          const f = e.currentTarget,
            d = new FormData(f);
          act(async () => {
            await password(session!.user.username, String(d.get('next')), String(d.get('old')));
            f.reset();
            setNotice('Password updated');
          });
        }}><input required type="password" name="old" placeholder="Current password" /><input required type="password" name="next" placeholder="New password" /><button>Change password</button></form>{notice && <p role="status">{notice}</p>}</section> : <>{options.length > 1 && <div><label htmlFor="resource-select">Resource</label> <select id="resource-select" value={resource && id(resource)} onChange={e => select(e.target.value)}>{options.map(r => <option key={id(r)} value={id(r)}>{r.name}{r.group && '.' + r.group} · {r.version}</option>)}</select></div>}{resource && (!resource.namespaced || namespace) ? <Resources key={[page, id(resource), namespace].join(':')} r={resource} ns={namespace || ''} work={page === 'Workloads'} /> : <section>{discovery.isLoading ? 'Discovering resources…' : 'No resources available'}</section>}</>}</main></div>;
}
