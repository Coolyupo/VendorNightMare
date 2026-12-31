import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Icon } from '../components/Icon';

const navigation = [
  ['Overview', 'overview'],
  ['Workloads', 'workloads'],
  ['Traffic', 'traffic'],
  ['Catalog', 'catalog'],
  ['Explorer', 'explorer']
] as const;
export const pages = navigation.map(([page]) => page);
export const adminPages = ['Tenants', 'Users', 'Groups'];
export const route = (page: string) => (adminPages.includes(page) ? '/admin/' : '/') + page.toLowerCase();

export function Sidebar({ active, pathname }: { active: string; pathname: string }) {
  const [open, setOpen] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!sidebar.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <aside className="sidebar" ref={sidebar} onKeyDown={e => {
    if (e.key === 'Escape' && open && toggle.current?.offsetWidth) {
      e.preventDefault();
      setOpen(false);
      toggle.current.focus();
    }
  }}>
    <div className="brand"><Icon name="brand" /> Akuma
      <button type="button" className="nav-toggle" ref={toggle} aria-label="Main menu" aria-expanded={open} aria-controls="main-navigation" onClick={() => setOpen(!open)}><Icon name="menu" /></button>
    </div>
    <nav id="main-navigation" aria-label="Main navigation" data-expanded={open || undefined}>
      {navigation.map(([page, icon]) => <Link key={page} className="nav-link" to={route(page)}
        aria-current={active === page ? 'page' : undefined} activeOptions={{ exact: true }}
        onClick={() => {
          setOpen(false);
          if (toggle.current?.offsetWidth) document.querySelector<HTMLElement>('main h1[tabindex]')?.focus();
        }}><Icon name={icon} />{page}</Link>)}
    </nav>
  </aside>;
}
