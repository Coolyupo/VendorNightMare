import { useEffect, useState, useRef } from 'react';
import { Dialog } from '../components/Dialog';
import { color, useResolvedTheme } from '../theme';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { base, request, identify } from '../api/client';
import { wsUrl } from '../api/watch';
import { channel, decodeFrame, closeStdin } from '../api/exec';
function terminalTheme() {
  return {
    background: color('surface-container-lowest'),
    foreground: color('on-surface'),
    cursor: color('primary'),
    cursorAccent: color('on-primary'),
    selectionBackground: color('secondary-container'),
    selectionForeground: color('on-secondary-container'),
    black: color('surface-container-lowest'),
    red: color('error'),
    green: color('success'),
    yellow: color('warning'),
    blue: color('tertiary'),
    magenta: color('secondary'),
    cyan: color('primary'),
    white: color('on-surface'),
    brightBlack: color('on-surface-variant'),
    brightRed: color('error'),
    brightGreen: color('success'),
    brightYellow: color('warning'),
    brightBlue: color('tertiary'),
    brightMagenta: color('secondary'),
    brightCyan: color('primary'),
    brightWhite: color('on-surface')
  };
}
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
  const closeButton = useRef<HTMLButtonElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const theme = useResolvedTheme();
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
        screenReaderMode: true,
        minimumContrastRatio: 4.5,
        theme: terminalTheme()
      }),
      fit = new FitAddon();
    terminal.current = term;
    term.attachCustomKeyEventHandler(event => {
      if (event.type !== 'keydown' || event.key !== 'F6') return true;
      event.preventDefault();
      closeButton.current?.focus();
      return false;
    });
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
      terminal.current = null;
      term.dispose();
    };
  }, [path, mode, container]);
  useEffect(() => {
    if (terminal.current) terminal.current.options.theme = terminalTheme();
  }, [theme]);
  return <Dialog title={mode + ' · ' + pod.metadata.name} onClose={close} dismissible={mode !== 'Terminal'}
    actions={<button ref={closeButton} className="text" onClick={close}>Close</button>}>
    <label className="field">Container<select value={container} onChange={e => set(e.target.value)}>{pod.spec.containers.map((c: any) => <option key={c.name}>{c.name}</option>)}</select></label>
    {mode === 'Logs' ? <pre>{logs}</pre> : <><p>Press F6 to move focus from the terminal to Close.</p><div className="terminal-host" ref={host} /></>}
  </Dialog>;
}
