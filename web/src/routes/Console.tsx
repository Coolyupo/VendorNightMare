import { useState, useEffect, useSyncExternalStore } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { session, identify, api, projects, preference, me, password } from '../api/client';
import { discover } from '../api/discovery';
import { Workloads } from '../features/workloads/Workloads';
import { Traffic } from '../features/traffic/Traffic';
import { Explorer } from '../features/explorer/Explorer';
import { Resources } from '../features/Resources';
import { Catalog } from '../features/catalog/Catalog';
import { Overview } from '../features/overview/Overview';
import { Sidebar, pages, adminPages, route } from '../layouts/Sidebar';
import { AccountMenu } from '../layouts/AccountMenu';
import { Icon } from '../components/Icon';
import { useApplyTheme, useResolvedTheme, type ThemePreference } from '../theme';
import { useAllowed } from '../rbac/Can';

/** Pages whose heading differs from their navigation label. */
const headings: Record<string, { title?: string; description: string }> = {
  Overview: { title: 'Cluster Health & Telemetry', description: 'Current health, capacity and events for the resources you can access.' },
  Workloads: { description: 'Manage deployments, pods, autoscaling, storage and configuration.' },
  Traffic: { title: 'Traffic & Service Mesh', description: 'Inspect Service-to-Pod flows and network policies, and simulate a path.' },
  Catalog: { title: 'Helm Catalog', description: 'Browse synced charts and manage releases in the selected project.' },
  Explorer: { title: 'API Resource Explorer', description: 'Browse Kubernetes resource kinds by API group and scope.' }
};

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
      <strong className="brand"><span className="brand-mark"><Icon name="brand" /></span>Akuma</strong>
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
    : /^\/workloads(?:\/|$)/.test(pathname) ? 'Workloads'
    : /^\/traffic(?:\/|$)/.test(pathname) ? 'Traffic'
    : /^\/catalog(?:\/|$)/.test(pathname) ? 'Catalog'
    : /^\/explorer(?:\/|$)/.test(pathname) ? 'Explorer'
    : [...pages, ...adminPages, 'Settings'].find(p => route(p) === pathname) ?? 'Unknown page';
  const [ns, choose] = useState('');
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
  const nextTheme = useResolvedTheme() === 'dark' ? 'light' : 'dark';
  const heading = headings[page];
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
  const adminResource = adminPages.includes(page)
    ? (discovery.data?.resources || []).find(r =>
        r.name === page.toLowerCase()
        && r.group === (page === 'Tenants' ? 'tenancy.akuma.io' : 'iam.akuma.io')
      )
    : undefined;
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

  const saveTheme = (next: string) => act(async () => {
    await preference({ theme: next });
    await profile.refetch();
  });

  function content() {
    if (adminPage && !admin) return <section>Access denied</section>;
    if (page === 'Workloads') return <Workloads namespace={namespace} projects={names} pathname={pathname} />;
    if (page === 'Overview') return <Overview namespace={namespace} username={username} />;
    if (page === 'Traffic') return <Traffic namespace={namespace} pathname={pathname} />;
    if (page === 'Explorer') return <Explorer resources={discovery.data?.resources || []} isLoading={discovery.isLoading} namespace={namespace} pathname={pathname} />;
    if (page === 'Catalog') return <Catalog key={namespace} ns={namespace || ''} pathname={pathname} />;
    if (page === 'Settings') return <section>
      <h2>Preferences</h2>
      <div className="field">
        <label htmlFor="theme-select">Theme</label>
        <select id="theme-select" value={theme} onChange={e => void saveTheme(e.target.value)}>{['Dark', 'Light', 'System'].map(v => <option key={v} value={v.toLowerCase()}>{v}</option>)}</select>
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
    return adminResource
      ? <Resources key={[page, adminResource.group, adminResource.version, adminResource.name].join(':')} r={adminResource} ns="" />
      : <section>{discovery.isLoading ? 'Discovering resources…' : 'No resources available'}</section>;
  }

  return <div className="shell">
    <Sidebar active={page} pathname={pathname} />
    <main>
      <header className="top">
        <span className="breadcrumb">Local cluster<span aria-hidden="true">/</span><strong>{page}</strong></span>
        <div className="top-controls">
          <button type="button" className="icon-label" aria-label={`Switch to ${nextTheme === 'light' ? 'Light' : 'Dark'} theme`} onClick={() => void saveTheme(nextTheme)}>
            <Icon name={nextTheme} size={18} />{nextTheme === 'light' ? 'Light' : 'Dark'}
          </button>
          <div className="pill-field">
            <label htmlFor="project-select">Project</label>
            <select id="project-select" value={namespace || ''} onChange={e => choose(e.target.value)}>
              {names.map(n => <option key={n}>{n}</option>)}
            </select>
          </div>
          <AccountMenu username={username} admin={admin} onSignOut={() => void act(async () => {
            await api('/auth/logout', 'POST');
            identify(null);
          })} />
        </div>
      </header>
      <header className="page-header">
        <div>
          <h1 tabIndex={-1}>{heading?.title ?? page}</h1>
          {heading && <p>{heading.description}</p>}
        </div>
      </header>
      {workspaceError && <p role="alert">{String(workspaceError)}</p>}
      {needsDiscovery && !!discovery.data?.errors.length && <p>Discovery unavailable for {discovery.data.errors.join(', ')}</p>}
      {content()}
    </main>
  </div>;
}
