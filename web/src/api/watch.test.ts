// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { subscribe } from './watch';
import { identify, session } from './client';
it('multiplexes, relists on 410, stops denied subscriptions and logs out on 1008', async () => {
  const send = vi.fn(),
    close = vi.fn();
  const socket: any = {readyState: 0, send, close};
  vi.stubGlobal('WebSocket', function () { return socket; });
  identify({
    user: {
      username: 'alice',
      groups: []
    },
    csrfToken: 'token'
  });
  try {
    const subscription = {
      path: '/api/v1/namespaces/team-a/pods',
      version: '1',
      event: vi.fn(),
      error: vi.fn(),
      relist: vi.fn(async () => '10')
    };
    const end = subscribe(subscription);
    const other = subscribe({
      ...subscription,
      path: '/apis/apps/v1/namespaces/team-a/deployments'
    });
    socket.readyState = 1;
    socket.onopen();
    expect(send).toHaveBeenCalledTimes(2);
    const id = JSON.parse(send.mock.calls[0][0]).id;
    const event = (type: string, object: object) => socket.onmessage({
      data: JSON.stringify({
        id,
        event: {
          type,
          object
        }
      })
    });
    await event('ERROR', {
      code: 410
    });
    expect(JSON.parse(send.mock.lastCall![0]).resourceVersion).toBe('10');
    await event('ADDED', {
      metadata: {
        name: 'pod',
        resourceVersion: '11'
      }
    });
    expect(subscription.event).toHaveBeenCalledTimes(1);
    await event('ERROR', {
      code: 403
    });
    await event('MODIFIED', {});
    expect(subscription.event).toHaveBeenCalledTimes(1);
    expect(subscription.error).toHaveBeenCalled();
    socket.onclose({
      code: 1008
    });
    expect(session).toBeNull();
    end();
    other();
  } finally {
    vi.unstubAllGlobals();
  }
});
