// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useApplyTheme, useResolvedTheme, type ThemePreference } from './theme';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  vi.unstubAllGlobals();
});

it('applies explicit preferences and uses Dark when system preference is unavailable', () => {
  vi.stubGlobal('matchMedia', undefined);
  const { rerender, result } = renderHook(({ theme }: { theme: ThemePreference }) => {
    useApplyTheme(theme);
    return useResolvedTheme();
  }, { initialProps: { theme: 'dark' } });
  expect(result.current).toBe('dark');
  rerender({ theme: 'light' });
  expect(result.current).toBe('light');
  rerender({ theme: 'system' });
  expect(result.current).toBe('dark');
});

it('follows System changes and removes the listener when unmounted', () => {
  const media = Object.assign(new EventTarget(), { matches: false });
  const added = vi.spyOn(media, 'addEventListener');
  const removed = vi.spyOn(media, 'removeEventListener');
  vi.stubGlobal('matchMedia', vi.fn(() => media));
  const { result, unmount } = renderHook(() => {
    useApplyTheme('system');
    return useResolvedTheme();
  });
  expect(result.current).toBe('light');
  act(() => {
    media.matches = true;
    media.dispatchEvent(new Event('change'));
  });
  expect(result.current).toBe('dark');
  unmount();
  expect(removed).toHaveBeenCalledWith('change', added.mock.calls[0][1]);
});
