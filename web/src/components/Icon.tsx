const paths = {
  brand: 'M12 2 22 12 12 22 2 12Z M12 7 17 12 12 17 7 12Z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  account: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v1',
  chevron: 'm6 9 6 6 6-6',
  overview: 'M3 3h8v8H3zM13 3h8v5h-8zM3 13h8v8H3zM13 10h8v11h-8z',
  workloads: 'M4 4h16v6H4zM4 14h16v6H4zM7 7h1m-1 10h1',
  traffic: 'M3 6h17m-4-4 4 4-4 4M21 18H4m4-4-4 4 4 4',
  catalog: 'm12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
  explorer: 'M3 19V5h7l2 2h9v12z',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" data-icon="" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
