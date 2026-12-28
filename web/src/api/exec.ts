export function channel(id: number, text: string) {
  const payload = new TextEncoder().encode(text);
  const frame = new Uint8Array(payload.length + 1);
  frame[0] = id;
  frame.set(payload, 1);
  return frame;
}

export function decodeFrame(buffer: ArrayBuffer) {
  const [id] = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1));
  return { id, payload: new Uint8Array(buffer).subarray(1) };
}

export function closeStdin(protocol: string) {
  return protocol === 'v5.channel.k8s.io' ? Uint8Array.of(255, 0) : undefined;
}
