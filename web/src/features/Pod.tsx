import { useEffect, useState, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { base, request, identify } from '../api/client';
import { wsUrl } from '../api/watch';
import { channel, decodeFrame, closeStdin } from '../api/exec';
export function Pod({
  path,
  mode,
  pod,
  close
}: {
  path: string;
  mode: string;
  pod: any;
  close: () => void;
}) {
  const [container, set] = useState(pod.spec.containers[0].name);
  const host = useRef<HTMLDivElement>(null);
  const [logs, write] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    write('');
    const query = new URLSearchParams({
      container
    });
    if (mode === 'Logs') {
      query.set('follow', 'true');
      query.set('tailLines', '5000');
      (async () => {
        const reader = (await request(path + '/log?' + query, 'GET', undefined, {}, abort.signal)).body!.pipeThrough(new TextDecoderStream()).getReader();
        while (active) {
          const {
            value,
            done
          } = await reader.read();
          if (done) break;
          if (active) write(old => (old + value).split('\n').slice(-5000).join('\n'));
        }
      })().catch(e => {
        if (active) write(String(e));
      });
      return () => {
        active = false;
        abort.abort();
      };
    }
    const term = new Terminal({
        screenReaderMode: true
      }),
      fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    fit.fit();
    for (const [k, v] of Object.entries({
      command: '/bin/sh',
      stdin: 'true',
      stdout: 'true',
      tty: 'true'
    })) query.set(k, v);
    const ws = new WebSocket(wsUrl(base + path + '/exec?' + query), ['v5.channel.k8s.io', 'v4.channel.k8s.io']);
    ws.binaryType = 'arraybuffer';
    const resize = () => {
      fit.fit();
      if (ws.readyState === 1) ws.send(channel(4, JSON.stringify({
        Width: term.cols,
        Height: term.rows
      })));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host.current!);
    ws.onopen = resize;
    ws.onmessage = e => {
      const { id, payload } = decodeFrame(e.data);
      if (id === 255 && payload[0] === 0) {
        term.options.disableStdin = true;
        return;
      }
      if ([1, 2, 3].includes(id)) term.write(payload);
      if (id === 3) ws.close();
    };
    ws.onclose = e => {
      if (active) term.writeln('Session closed');
      if (e.code === 1008 && active) identify(null);
    };
    term.onData(text => {
      if (ws.readyState === 1) ws.send(channel(0, text));
    });
    return () => {
      active = false;
      observer.disconnect();
      const closeFrame = closeStdin(ws.protocol);
      if (ws.readyState === 1 && closeFrame) ws.send(closeFrame);
      ws.close();
      term.dispose();
    };
  }, [path, mode, container]);
  return <dialog open><header><h2>{mode} · {pod.metadata.name}</h2><button onClick={close}>Close</button></header><select value={container} onChange={e => set(e.target.value)}>{pod.spec.containers.map((c: any) => <option key={c.name}>{c.name}</option>)}</select>{mode === 'Logs' ? <pre>{logs}</pre> : <div ref={host} />}</dialog>;
}
