import { useLayoutEffect, useSyncExternalStore } from 'react';

export type ThemePreference = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

const themeEvent = 'console-theme-change';

function subscribe(notify: () => void) {
  document.addEventListener(themeEvent, notify);
  return () => document.removeEventListener(themeEvent, notify);
}

export function useApplyTheme(preference: ThemePreference) {
  useLayoutEffect(() => {
    const media = preference === 'system' ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined;
    const update = () => {
      const theme = preference === 'system' ? (media?.matches === false ? 'light' : 'dark') : preference;
      if (document.documentElement.dataset.theme === theme) return;
      document.documentElement.dataset.theme = theme;
      document.dispatchEvent(new Event(themeEvent));
    };
    update();
    media?.addEventListener('change', update);
    return () => media?.removeEventListener('change', update);
  }, [preference]);
}

export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
}

export function color(role: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-' + role).trim();
  return /^#[\da-f]{3}$/i.test(value) ? '#' + [...value.slice(1)].map(digit => digit.repeat(2)).join('') : value;
}
