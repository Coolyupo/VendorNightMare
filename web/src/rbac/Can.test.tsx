// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Can } from './Can';
import { cache } from '../api/client';
it('keeps operations available for incomplete namespace rules', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    status: {
      incomplete: true,
      resourceRules: []
    }
  })));
  try {
    render(<QueryClientProvider client={cache}><Can access={{
        group: '',
        resource: 'pods',
        subresource: 'log',
        namespace: 'team-a',
        verb: 'get'
      }}>Logs</Can></QueryClientProvider>);
    expect(await screen.findByText('Logs')).toBeTruthy();
  } finally {
    cleanup();
    cache.clear();
    vi.unstubAllGlobals();
  }
});
