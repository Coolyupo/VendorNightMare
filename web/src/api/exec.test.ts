import { expect, it } from 'vitest';
import { channel, closeStdin, decodeFrame } from './exec';

it('preserves binary channel prefixes and UTF-8 payloads', () => {
  for (const id of [0, 1, 2, 3, 4]) {
    const frame = channel(id, 'λ');
    expect(decodeFrame(frame.buffer).id).toBe(id);
    expect(new TextDecoder().decode(decodeFrame(frame.buffer).payload)).toBe('λ');
  }
  expect(decodeFrame(new ArrayBuffer(0)).payload).toHaveLength(0);
});

it('sends stdin close only for the negotiated v5 protocol', () => {
  expect(closeStdin('v5.channel.k8s.io')).toEqual(Uint8Array.of(255, 0));
  expect(closeStdin('v4.channel.k8s.io')).toBeUndefined();
});
