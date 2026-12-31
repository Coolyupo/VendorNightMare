import { useState, useEffect, useSyncExternalStore } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { session, identify, api, projects, preference, me, password } from '../api/client';
import { discover } from '../api/discovery';
import { Workloads } from '../features/workloads/Workloads';
import { Resources } from '../features/Resources';
import { Catalog } from '../features/catalog/Catalog';
import { Overview } from '../features/overview/Overview';
import { Sidebar, pages, adminPages, route } from '../layouts/Sidebar';
import { AccountMenu } from '../layouts/AccountMenu';
import { Icon } from '../components/Icon';
import { useApplyTheme, type ThemePreference } from '../theme';
import { useAllowed } from '../rbac/Can';

const listen = (fn: () => void) => {
  window.addEventListener('identity', fn);
  return () => window.removeEventListener('identity', fn);
};

export function Console() {
  const identity = useSyncExternalStore(listen, () => session);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api('/auth/session').then(identify).catch(() => {}).finally(() => setLoading(false));
  }, []);
  if (!loading && identity) return <Workspace key={identity.csrfToken} username={identity.user.username} />;
  return <Login loading={loading} />;
}

function Login({ loading }: { loading: boolean }) {
  const navigate = useNavigate();
  const [err, error] = useState('');
  useApplyTheme('dark');
  if (loading) return <main className="login">Connecting…</main>;
  return <main className="login">
    <form onSubmit={async e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      try {
        const identity = await api('/auth/login', 'POST', Object.fromEntries(data));
        await navigate({ to: '/' });
        identify(identity);
      } catch (e) {
        error(String(e));
      }
    }}>
      <strong className="brand"><Icon name="brand" /> Akuma</strong>
      <h1>Cluster sign in</h1>
      <label>Username<input name="username" autoComplete="username" required /></label>
      <label>Password<input name="password" autoComplete="current-password" type="password" required /></label>
      <button className="filled">Sign in</button>
      {err && <p role="alert">{err}</p>}
    </form>
  </main>;
}

function Workspace({ username }: { username: string }) {
  const pathname = useRouterState({ select: s => s.location.pathname });
  const page = pathname === '/' ? 'Overview'
    : /^\/workloads(?:\/|$)/.test(pathname) ? 'Workloads' : [...pages, ...adminPages, 'Settings'].find(p => route(p) === pathname) ?? 'Unknown page';
  const [ns, choose] = useState('');
  const [selected, select] = useState('');
  const [err, error] = useState('');
  const [notice, setNotice] = useState('');
  const list = useQuery({
    queryKey: ['projects'],
    queryFn: () => api(projects),
    refetchInterval: 30000,
    refetchOnWindowFocus: 'always'
  });
  const profile = useQuery({ queryKey: ['me'], queryFn: () => api(me) });
  const theme: ThemePreference = profile.isError ? 'dark' : profile.data?.preference?.theme ?? 'dark';
  useApplyTheme(theme);
  const admin = useAllowed({ verb: 'list', group: 'iam.akuma.io', resource: 'users' });
  const adminPage = pathname.startsWith('/admin/');
  const needsDiscovery = page === 'Explorer' || adminPage && admin;
  const discovery = useQuery({ queryKey: ['discovery'], queryFn: discover, enabled: needsDiscovery });
  const names: string[] = list.data?.items.map((p: any) => p.metadata.name) || [];
  const preferredNamespace = profile.data?.preference?.defaultNamespace;
  const namespace = names.includes(ns) ? ns : names.includes(preferredNamespace) ? preferredNamespace : names[0];
  const refreshProjects = list.refetch;
  useEffect(() => {
    const refresh = () => { void refreshProjects(); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refreshProjects]);
  const options = (discovery.data?.resources || []).filter(r => {
    // Secrets have their own page. A generic list or watch here would return their values.
    if (page === 'Explorer') return r.group !== '' || r.name !== 'secrets';
    return adminPages.includes(page) && r.name === page.toLowerCase()
      && r.group === (page === 'Tenants' ? 'tenancy.akuma.io' : 'iam.akuma.io');
  });
  const id = (r: typeof options[number]) => [r.group, r.version, r.name].join('/');
  const resource = options.find(r => id(r) === selected) || options[0];
  const workspaceError = err || list.error || (needsDiscovery && discovery.error) || profile.error;

  async function act(fn: () => Promise<unknown>) {
    try {
      error('');
      setNotice('');
      await fn();
    } catch (e) {
      error(String(e));
    }
  }

  function content() {
    if (adminPage && !admin) return <section>Access denied</section>;
    if (page === 'Workloads') return <Workloads namespace={namespace} projects={names} pathname={pathname} />;
    if (page === 'Overview') return <Overview namespace={namespace} username={username} />;
    if (page === 'Traffic') return <section><p>Traffic visualization is not available yet.</p></section>;
    if (page === 'Catalog') return <Catalog key={namespace} ns={namespace || ''} />;
    if (page === 'Settings') return <section>
      <h2>Preferences</h2>
      <div className="field">
        <label htmlFor="theme-select">Theme</label>
        <select id="theme-select" value={theme} onChange={e => {
          const next = e.target.value;
          void act(async () => {
            await preference({ theme: next });
            await profile.refetch();
          });
        }}>{['Dark', 'Light', 'System'].map(v => <option key={v} value={v.toLowerCase()}>{v}</option>)}</select>
      </div>
      <h2>Change password</h2>
      <form className="form-actions" onSubmit={e => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        void act(async () => {
          await password(username, String(data.get('next')), String(data.get('old')));
          form.reset();
          setNotice('Password updated');
        });
      }}>
        <input required type="password" name="old" aria-label="Current password" placeholder="Current password" />
        <input required type="password" name="next" aria-label="New password" placeholder="New password" />
        <button className="filled">Change password</button>
      </form>
      {notice && <p role="status">{notice}</p>}
    </section>;
    return <>
      {options.length > 1 && <div className="field">
        <label htmlFor="resource-select">Resource</label>
        <select id="resource-select" value={resource && id(resource)} onChange={e => select(e.target.value)}>
          {options.map(r => <option key={id(r)} value={id(r)}>{r.name}{r.group && '.' + r.group} · {r.version}</option>)}
        </select>
      </div>}
      {resource && (!resource.namespaced || namespace)
        ? <Resources key={[page, id(resource), namespace].join(':')} r={resource} ns={namespace || ''} />
        : <section>{discovery.isLoading ? 'Discovering resources…' : 'No resources available'}</section>}
    </>;
  }

  return <div className="shell">
    <Sidebar active={page} pathname={pathname} />
    <main>
      <header className="top">
        <span>Local cluster</span>
        <AccountMenu username={username} admin={admin} onSignOut={() => void act(async () => {
          await api('/auth/logout', 'POST');
          identify(null);
        })} />
      </header>
      <header className="page-header">
        <h1 tabIndex={-1}>{page}</h1>
        <div className="field">
          <label htmlFor="project-select">Project</label>
          <select id="project-select" value={namespace || ''} onChange={e => choose(e.target.value)}>
            {names.map(n => <option key={n}>{n}</option>)}
          </select>
        </div>
      </header>
      {workspaceError && <p role="alert">{String(workspaceError)}</p>}
      {needsDiscovery && !!discovery.data?.errors.length && <p>Discovery unavailable for {discovery.data.errors.join(', ')}</p>}
      {content()}
    </main>
  </div>;
}
