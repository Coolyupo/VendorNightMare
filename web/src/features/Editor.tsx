import { useEffect, useLayoutEffect, useRef } from 'react';
import { color, useResolvedTheme } from '../theme';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import Worker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import 'monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution';
Object.assign(self, {
  MonacoEnvironment: {
    getWorker: () => new Worker()
  }
});
export default function Editor({
  initial,
  change
}: {
  initial: string;
  change: (text: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const theme = useResolvedTheme();
  useLayoutEffect(() => {
    monaco.editor.defineTheme('console', {
      base: theme === 'dark' ? 'vs-dark' : 'vs',
      inherit: true,
      rules: [
        { token: '', foreground: color('on-surface').slice(1) },
        { token: 'type', foreground: color('primary').slice(1) },
        { token: 'string', foreground: color('success').slice(1) },
        { token: 'number', foreground: color('warning').slice(1) },
        { token: 'keyword', foreground: color('tertiary').slice(1) },
        { token: 'comment', foreground: color('on-surface-variant').slice(1) },
        { token: 'delimiter', foreground: color('on-surface').slice(1) }
      ],
      colors: {
        'editor.background': color('surface-container-lowest'),
        'editor.foreground': color('on-surface'),
        'editorLineNumber.foreground': color('on-surface-variant'),
        'editorLineNumber.activeForeground': color('on-surface'),
        'editorCursor.foreground': color('primary'),
        'editor.lineHighlightBackground': color('surface-container'),
        'editor.selectionBackground': color('secondary-container'),
        'editorError.foreground': color('error'),
        'editorWarning.foreground': color('warning'),
        'focusBorder': color('primary')
      }
    });
    monaco.editor.setTheme('console');
  }, [theme]);
  useEffect(() => {
    const ed = monaco.editor.create(host.current!, {
      value: initial,
      language: 'yaml',
      theme: 'console',
      tabFocusMode: true,
      automaticLayout: true,
      minimap: {
        enabled: false
      },
      ariaLabel: 'Resource YAML'
    });
    ed.onDidChangeModelContent(() => change(ed.getValue()));
    return () => {
      const model = ed.getModel();
      ed.dispose();
      model?.dispose();
    };
  }, [initial, change]);
  return <div className="editor-host" ref={host} />;
}
