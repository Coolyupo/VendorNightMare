import { useState } from 'react';
import { read, write, type Field, type Json } from './schema';
export function ValuesForm({
  list,
  values,
  errors,
  change
}: {
  list: Field[];
  values: Json;
  errors: Record<string, string>;
  change: (values: Json) => void;
}) {
  return <>{list.map(f => {
      const id = f.path.join('.');
      return <Input key={id} id={'value-' + id} field={f} value={read(values, f.path)} error={errors[id]} change={v => change(write(values, f.path, v))} />;
    })}</>;
}
function Input({
  id,
  field: f,
  value,
  error,
  change
}: {
  id: string;
  field: Field;
  value: unknown;
  error?: string;
  change: (value: unknown) => void;
}) {
  // Keeps partial input such as "1." visible while the parsed number is stored.
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const hint = f.fallback === undefined ? '' : 'Default: ' + JSON.stringify(f.fallback);
  const common = {
    id,
    'aria-invalid': !!error,
    'aria-describedby': id + '-help'
  };
  const options = f.options || (f.type === 'boolean' ? [true, false] : undefined);
  return <div className="dialog-field"><label htmlFor={id}>{f.label}{f.required && ' *'}</label>{options ? <select {...common} value={options.indexOf(value)} onChange={e => change(options[Number(e.target.value)])}><option value={-1}>{hint || 'Not set'}</option>{options.map((o, i) => <option key={i} value={i}>{String(o)}</option>)}</select> : <input {...common} inputMode={f.type === 'string' ? undefined : 'decimal'} placeholder={hint} value={text} onChange={e => {
      const raw = e.target.value;
      setText(raw);
      if (f.type === 'string') change(raw === '' && !f.required ? undefined : raw);
      // An unparsable number is stored as text so that validation reports it.
      else change(raw.trim() === '' ? undefined : Number.isFinite(Number(raw)) ? Number(raw) : raw);
    }} />}<small id={id + '-help'}> {f.description}</small>{error && <span role="alert"> {error}</span>}</div>;
}
