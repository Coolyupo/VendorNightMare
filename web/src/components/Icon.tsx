const paths = {
  brand: 'm12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  menu: 'M4 6h16M4 12h16M4 18h16',
  chevron: 'm6 9 6 6 6-6',
  previous: 'm15 6-6 6 6 6',
  next: 'm9 6 6 6-6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  search: 'm20 20-5-5M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z',
  add: 'M12 5v14M5 12h14',
  play: 'm8 5 11 7-11 7z',
  light: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M19 5l-1.4 1.4M6.4 17.6 5 19',
  dark: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z',
  sync: 'M20 11a8 8 0 0 0-14.5-4L4 9m0-5v5h5M4 13a8 8 0 0 0 14.5 4L20 15m0 5v-5h-5',
  overview: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  workloads: 'm12 3 9 6-9 6-9-6zM3 14l9 6 9-6',
  traffic: 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM12 9V5m0 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm-2.6 8.5L5.5 17m0 0a1.5 1.5 0 1 0-2 2 1.5 1.5 0 0 0 2-2Zm9.1-3.5 3.9 3.5m0 0a1.5 1.5 0 1 0 2 2 1.5 1.5 0 0 0-2-2',
  catalog: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  explorer: 'M3 19V5h6l2 2h9v3M3 19l3-9h16l-3 9z',
  tenants: 'M4 21V3h10v18M14 9h6v12M2 21h20M8 7h2m-2 4h2m-2 4h2m7-2h0m0 4h0',
  users: 'M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 20a7 7 0 0 1 14 0zM16 4a4 4 0 0 1 0 8m2 3a7 7 0 0 1 4 5',
  groups: 'M15 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  settings: 'M4 7h9m5 0h2M4 17h2m5 0h9M18 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM11 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  signout: 'M10 4H4v16h6M9 12h12m-4-4 4 4-4 4',
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" data-icon="" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
