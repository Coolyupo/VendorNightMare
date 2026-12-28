import { Link } from '@tanstack/react-router';
export const pages = ['Workloads', 'Catalog', 'Explorer', 'Tenants', 'Users', 'Groups', 'Settings'];
export const route = (page: string) => ['Tenants', 'Users', 'Groups'].includes(page) ? '/admin/' + page.toLowerCase() : '/' + page.toLowerCase();
export function Sidebar({
  admin,
  active
}: {
  admin: boolean;
  active: string;
}) {
  return <aside><strong className="brand">◈ &nbsp; Akuma</strong><small>CLUSTER CONSOLE</small><nav>{pages.filter(p => admin || !route(p).startsWith('/admin')).map(p => <Link className={active === p ? 'active' : ''} key={p} to={route(p)}>{p}</Link>)}</nav></aside>;
}
