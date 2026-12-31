import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Icon, type IconName } from '../components/Icon';
import { adminPages, route } from './Sidebar';

const icons: Record<string, IconName> = { Tenants: 'tenants', Users: 'users', Groups: 'groups', Settings: 'settings' };

export function AccountMenu({ username, admin, onSignOut }: {
  username: string;
  admin: boolean;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = () => Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  useLayoutEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!container.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return <div className="account" ref={container}>
    <button ref={button} type="button" className="account-button" aria-label={'Account: ' + username} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)} onKeyDown={e => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setOpen(true);
          items()[0]?.focus();
        }
      }}><span className="account-avatar" aria-hidden="true">{username.slice(0, 1).toUpperCase()}</span>{username}<Icon name="chevron" size={16} /></button>
    {open && <div className="account-menu">
      <p>{username}{admin && <small>Platform administrator</small>}</p>
      <div id={id} role="menu" aria-label={'Account actions for ' + username} ref={menu}
        onBlur={e => {
          if (!container.current?.contains(e.relatedTarget)) setOpen(false);
        }}
        onKeyDown={e => {
          const entries = items();
          const index = entries.indexOf(document.activeElement as HTMLElement);
          if (e.key === 'Tab') {
            // Resume the document's tab order from the trigger.
            close();
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            close();
            return;
          }
          const next = e.key === 'Home' ? 0 : e.key === 'End' ? entries.length - 1
            : e.key === 'ArrowDown' ? (index + 1) % entries.length
              : e.key === 'ArrowUp' ? (index - 1 + entries.length) % entries.length : undefined;
          if (next !== undefined) {
            e.preventDefault();
            entries[next]?.focus();
          }
        }}>
        {[...(admin ? adminPages : []), 'Settings'].map(page => <Link key={page} to={route(page)} role="menuitem" tabIndex={-1} onClick={close}><Icon name={icons[page]} size={18} />{page}</Link>)}
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => { close(); onSignOut(); }}><Icon name="signout" size={18} />Sign out</button>
      </div>
    </div>}
  </div>;
}
