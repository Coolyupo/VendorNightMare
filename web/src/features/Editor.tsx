import { useEffect, useRef } from 'react';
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
  useEffect(() => {
    const ed = monaco.editor.create(host.current!, {
      value: initial,
      language: 'yaml',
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
  return <div style={{
    height: 340
  }} ref={host} />;
}
