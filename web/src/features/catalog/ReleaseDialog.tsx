import { useMemo, useState } from 'react';
import { parse, stringify } from 'yaml';
import { Dialog } from '../../components/Dialog';
import { api } from '../../api/client';
import { releasePath, type Release, type Template } from './resources';
import { fields, isObject, validate, type Json } from './schema';
import { ValuesForm } from './ValuesForm';
/** Installs a chart, or upgrades `release` to a chosen version while keeping its values. */
export function ReleaseDialog({
  ns,
  versions,
  initial,
  release,
  close,
  done
}: {
  ns: string;
  versions: Template[];
  initial?: Template;
  release?: Release;
  close: () => void;
  done: () => Promise<unknown>;
}) {
  const [selected, select] = useState(initial?.metadata.name || ''),
    [name, setName] = useState(''),
    [values, setValues] = useState<Json>(release?.spec.values || {}),
    // Text being edited as YAML; null while the form is shown.
    [draft, setDraft] = useState<string | null>(null),
    [submitted, submit] = useState(false),
    [busy, setBusy] = useState(false),
    [err, error] = useState('');
  const template = versions.find(t => t.metadata.name === selected);
  const form = useMemo(() => fields(template?.spec.valuesSchema), [template]);
  const hasForm = form.fields.length > 0;
  const yaml = !hasForm || draft !== null;
  const text = draft ?? (Object.keys(values).length ? stringify(values) : '');
  const errors = submitted && !yaml ? validate(form.fields, values) : {};
  function parsed(): Json {
    if (!yaml) return values;
    const v = parse(text) ?? {};
    if (!isObject(v)) throw new Error('Values must be a YAML mapping');
    return v;
  }
  function attempt(fn: () => void) {
    try {
      error('');
      fn();
    } catch (e) {
      error('Invalid YAML: ' + (e instanceof Error ? e.message : String(e)));
    }
  }
  async function save(next: Json) {
    submit(true);
    if (!template || !yaml && Object.keys(validate(form.fields, next)).length) return;
    setBusy(true);
    try {
      const spec = {
        templateRef: {
          name: template.metadata.name
        },
        values: next
      };
      if (release) {
        // Replaces values as a whole, tolerates concurrent status updates, and fails if the spec changed.
        await api(releasePath(ns, release.metadata.name), 'PATCH', [{
          op: 'test',
          path: '/metadata/generation',
          value: release.metadata.generation
        }, ...Object.entries(spec).map(([key, value]) => ({
          op: 'add',
          path: '/spec/' + key,
          value
        }))], {
          'Content-Type': 'application/json-patch+json'
        });
      } else await api(releasePath(ns), 'POST', {
        apiVersion: 'catalog.akuma.io/v1alpha1',
        kind: 'CatalogRelease',
        metadata: {
          name,
          namespace: ns
        },
        spec: {
          ...spec,
          paused: false
        }
      });
      await done();
      close();
    } catch (e) {
      error(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }
  const title = release ? 'Upgrade ' + release.metadata.name : 'Install ' + (initial?.spec.displayName || 'chart');
  return <Dialog title={title} onClose={close} dismissible={!busy}><form noValidate onSubmit={e => {
      e.preventDefault();
      if (busy) return;
      if (e.currentTarget.elements.namedItem('release-name') && !e.currentTarget.reportValidity()) return;
      attempt(() => void save(parsed()));
    }}>
 <p>Project: {ns}</p>{!release && <div><label htmlFor="release-name">Release name</label><br /><input id="release-name" name="release-name" required maxLength={53} pattern="[a-z0-9]([\-a-z0-9]*[a-z0-9])?" title="Lowercase letters, digits and hyphens" value={name} onChange={e => setName(e.target.value)} /></div>}
 <div><label htmlFor="release-version">Version</label><br /><select id="release-version" value={template ? selected : ''} onChange={e => attempt(() => {
          // Carry YAML edits over to whichever editor the new version uses.
          if (yaml) setValues(parsed());
          setDraft(null);
          select(e.target.value);
        })}>{!template && <option value="">Select a version</option>}{versions.map(t => <option key={t.metadata.name} value={t.metadata.name}>{t.spec.version}{versions.some(o => o !== t && o.spec.version === t.spec.version) && ` (${t.spec.sourceName}, ${t.spec.digest.slice(0, 8)})`}</option>)}</select></div>
 <header><h2>Values</h2>{hasForm && <button type="button" onClick={() => attempt(() => {
          if (yaml) setValues(parsed());
          setDraft(yaml ? null : text);
        })}>{yaml ? 'Use form' : 'Edit as YAML'}</button>}</header>
 {yaml ? <textarea aria-label="Values YAML" rows={14} spellCheck={false} className="yaml-values" placeholder="# Leave empty to use the chart defaults" value={text} onChange={e => setDraft(e.target.value)} /> : <ValuesForm key={selected} list={form.fields} values={values} errors={errors} change={setValues} />}
 {!yaml && form.unsupported.length > 0 && <p>Available only as YAML: {form.unsupported.join(', ')}</p>}
 <p role="alert">{err}</p><div className="dialog-actions"><button className="text" type="button" disabled={busy} onClick={close}>Close</button><button className="filled" disabled={busy || !template}>{release ? 'Upgrade' : 'Install'}</button></div></form></Dialog>;
}
