// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Pagination, usePagination } from './Pagination';

afterEach(cleanup);

function List({ count, filter = '' }: { count: number; filter?: string }) {
  const pager = usePagination(Array.from({ length: count }, (_, i) => 'item-' + (i + 1)), 6, filter);
  return <><output>{pager.items.join(' ')}</output><Pagination pager={pager} label="Things" noun="things" sizes={[6, 12]} /></>;
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const items = () => screen.getByRole('status').textContent;

it('shows the range, moves between pages and disables the ends', () => {
  render(<List count={13} />);
  expect(screen.getByText('Showing 1–6 of 13 things')).toBeTruthy();
  expect(button('Prev').disabled).toBe(true);
  fireEvent.click(button('Next'));
  expect(screen.getByText('Showing 7–12 of 13 things')).toBeTruthy();
  expect(button('Page 2').getAttribute('aria-current')).toBe('page');
  fireEvent.click(button('Page 3'));
  expect(items()).toBe('item-13');
  expect(button('Next').disabled).toBe(true);
  expect(button('Prev').disabled).toBe(false);
});

it('returns to page 1 when the page size or filter changes, even back to an earlier filter', () => {
  const { rerender } = render(<List count={13} />);
  fireEvent.click(button('Page 2'));
  fireEvent.change(screen.getByLabelText('Things rows per page'), { target: { value: '12' } });
  expect(screen.getByText('Showing 1–12 of 13 things')).toBeTruthy();
  fireEvent.click(button('Page 2'));
  rerender(<List count={13} filter="a" />);
  expect(screen.getByText('Showing 1–12 of 13 things')).toBeTruthy();
  rerender(<List count={13} />);
  expect(screen.getByText('Showing 1–12 of 13 things')).toBeTruthy();
});

it('falls back to the last page of a shorter list and shows no range for an empty one', () => {
  const { rerender } = render(<List count={13} />);
  fireEvent.click(button('Page 3'));
  rerender(<List count={8} />);
  expect(screen.getByText('Showing 7–8 of 8 things')).toBeTruthy();
  rerender(<List count={0} />);
  expect(screen.queryByText(/Showing/)).toBeNull();
  expect(items()).toBe('');
});

it('shortens long page lists around the current page', () => {
  render(<List count={60} />);
  const pages = () => screen.getAllByRole('button', { name: /^Page/ }).map(item => item.textContent);
  expect(pages()).toEqual(['1', '2', '10']);
  fireEvent.click(button('Page 10'));
  fireEvent.click(button('Prev'));
  expect(pages()).toEqual(['1', '8', '9', '10']);
});
