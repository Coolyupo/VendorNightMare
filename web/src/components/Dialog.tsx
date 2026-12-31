import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function Dialog({ title, onClose, dismissible = true, children, actions }: {
  title: string;
  onClose: () => void;
  dismissible?: boolean;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      if (opener instanceof HTMLElement && opener.isConnected && !opener.closest('dialog:not([open])')) opener.focus();
      else if (document.activeElement === document.body) document.querySelector<HTMLElement>('main h1[tabindex]')?.focus();
    };
  }, []);
  useEffect(() => {
    const dialog = ref.current!;
    const closed = () => {
      if (dismissible) onClose();
      else if (!dialog.open) dialog.showModal?.();
    };
    dialog.addEventListener('close', closed);
    return () => dialog.removeEventListener('close', closed);
  }, [dismissible, onClose]);
  return <dialog ref={ref} aria-labelledby={titleId} onCancel={e => {
    e.preventDefault();
    if (dismissible) onClose();
  }} onKeyDown={e => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (dismissible) onClose();
  }}>
    <h2 id={titleId}>{title}</h2>
    {children}
    {actions && <div className="dialog-actions">{actions}</div>}
  </dialog>;
}

type ActionProps = {
  title: string;
  confirmLabel: string;
  onClose: () => void;
};
type InputProps = { label: string; initial?: string; validate?: (value: string) => string | undefined };

function ActionDialog({ title, confirmLabel, onClose, children, danger, input, onConfirm }: ActionProps & {
  children?: ReactNode;
  danger?: boolean;
  input?: InputProps;
  onConfirm: (value: string) => void | Promise<void>;
}) {
  const [value, setValue] = useState(input?.initial ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const invalid = input?.validate?.(value);
  return <Dialog title={title} onClose={onClose} dismissible={!busy}>
    <form onSubmit={async e => {
      e.preventDefault();
      if (pending.current || invalid) return;
      pending.current = true;
      setBusy(true);
      setError('');
      try {
        await onConfirm(value);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        pending.current = false;
        setBusy(false);
      }
    }}>
      {children}
      {input && <label className="dialog-field">{input.label}<input value={value} onChange={e => setValue(e.target.value)} disabled={busy} /></label>}
      {invalid && <p>{invalid}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="text" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className={danger ? 'danger' : 'filled'} disabled={busy || !!invalid}>{confirmLabel}</button>
      </div>
    </form>
  </Dialog>;
}

export function ConfirmDialog({ requireText, onConfirm, ...props }: ActionProps & {
  children?: ReactNode;
  danger?: boolean;
  requireText?: string;
  onConfirm: () => void | Promise<void>;
}) {
  const input = requireText === undefined ? undefined : {
    label: 'Resource name',
    validate: (value: string) => value === requireText ? undefined : 'Enter the full name to confirm.'
  };
  return <ActionDialog {...props} input={input} onConfirm={onConfirm} />;
}

export function PromptDialog({ label, initial, validate, ...props }: ActionProps & InputProps & {
  onConfirm: (value: string) => void | Promise<void>;
}) {
  return <ActionDialog {...props} input={{ label, initial, validate }} />;
}
