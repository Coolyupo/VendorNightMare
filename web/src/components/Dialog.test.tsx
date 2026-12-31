// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfirmDialog, Dialog } from './Dialog';

afterEach(cleanup);

it('requires the exact name for clicks, Enter and form submission', async () => {
  const confirm = vi.fn();
  const close = vi.fn();
  const user = userEvent.setup();
  render(<ConfirmDialog title="Delete sample" requireText="sample" confirmLabel="Delete" onConfirm={confirm} onClose={close} />);
  const button = screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement;
  const input = screen.getByRole('textbox', { name: 'Resource name' });
  for (const wrong of ['other', 'Sample', 'sample ']) {
    await user.clear(input);
    await user.type(input, wrong);
    expect(button.disabled).toBe(true);
    await user.click(button);
    await user.keyboard('{Enter}');
    fireEvent.submit(button.form!);
  }
  expect(confirm).not.toHaveBeenCalled();
  await user.clear(input);
  await user.type(input, 'sample{Enter}');
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(confirm).toHaveBeenCalledOnce();
});

it('prevents dismissal during a write, then keeps the dialog open on failure', async () => {
  const close = vi.fn();
  let fail!: (error: Error) => void;
  render(<ConfirmDialog title="Delete sample" confirmLabel="Delete" onClose={close}
    onConfirm={() => new Promise<void>((_, reject) => { fail = reject; })} />);
  const dialog = screen.getByRole('dialog');
  const submit = screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement;
  fireEvent.click(submit);
  expect(submit.disabled).toBe(true);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(close).not.toHaveBeenCalled();
  fail(new Error('Delete failed'));
  expect((await screen.findByRole('alert')).textContent).toBe('Delete failed');
  expect(submit.disabled).toBe(false);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
});

it('honors dismissible and restores the opener when unmounted', () => {
  const close = vi.fn();
  const view = render(<button>Open</button>);
  const opener = screen.getByRole('button');
  opener.focus();
  view.rerender(<><button>Open</button><Dialog title="Terminal" onClose={close} dismissible={false}>Shell</Dialog></>);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(close).not.toHaveBeenCalled();
  view.rerender(<button>Open</button>);
  expect(document.activeElement).toBe(opener);
});
