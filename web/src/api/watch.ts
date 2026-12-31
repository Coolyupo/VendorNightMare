import { identify } from './client';
type Subscription = {
  path: string;
  version: string;
  event: (value: any) => void;
  relist: () => Promise<string>;
  error: (message: string) => void;
};
const subs = new Map<string, Subscription>();
let nextSubscriptionId = 0;
let socket: WebSocket | undefined,
  timer: ReturnType<typeof setTimeout> | undefined,
  delay = 500;
export function wsUrl(path: string) {
  return location.origin.replace(/^http/, 'ws') + path;
}
function send(id: string, s: Subscription) {
  if (socket?.readyState === 1) socket.send(JSON.stringify({
    action: 'subscribe',
    id,
    path: s.path,
    resourceVersion: s.version
  }));
}
function connect() {
  if (socket || timer || !subs.size) return;
  const ws = new WebSocket(wsUrl('/ws/watch'));
  socket = ws;
  ws.onopen = () => {
    delay = 500;
    for (const [id, s] of subs) send(id, s);
  };
  ws.onmessage = async ({
    data
  }) => {
    const {
      id,
      event
    } = JSON.parse(data);
    const s = subs.get(id);
    if (!s) return;
    if (event.type === 'ERROR') {
      if (event.object?.code === 410) {
        try {
          s.version = await s.relist();
          if (subs.has(id)) send(id, s);
        } catch (e) {
          s.error(String(e));
        }
      } else {
        subs.delete(id);
        s.error(event.object?.message || 'Watch denied');
      }
      return;
    }
    s.version = event.object?.metadata?.resourceVersion || s.version;
    if (event.type !== 'BOOKMARK') s.event(event);
  };
  ws.onclose = e => {
    if (socket !== ws) return;
    socket = undefined;
    if (e.code === 1008) {
      identify(null);
      return;
    }
    if (subs.size) {
      timer = setTimeout(() => {
        timer = undefined;
        connect();
      }, delay);
      delay = Math.min(30000, delay * 2);
    }
  };
}
function stop() {
  clearTimeout(timer);
  timer = undefined;
  const old = socket;
  socket = undefined;
  old?.close();
}
export function subscribe(s: Subscription) {
  // Watch identifiers only need to be unique within this client, including on HTTP.
  const id = String(++nextSubscriptionId);
  subs.set(id, s);
  send(id, s);
  connect();
  return () => {
    if (socket?.readyState === 1) socket.send(JSON.stringify({
      action: 'unsubscribe',
      id
    }));
    subs.delete(id);
    if (!subs.size) stop();
  };
}
if (typeof window !== 'undefined') window.addEventListener('identity', () => {
  subs.clear();
  stop();
});
