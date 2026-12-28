export type Json = Record<string, any>;
export type Field = {
  path: string[];
  label: string;
  description?: string;
  type: 'string' | 'number' | 'integer' | 'boolean';
  options?: unknown[];
  required: boolean;
  fallback?: unknown;
};
const scalars = ['string', 'number', 'integer', 'boolean'];
const blocked = ['__proto__', 'constructor', 'prototype'];
export const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
function typeOf(s: Json) {
  if (!s.type) return s.properties ? 'object' : undefined;
  const types = (Array.isArray(s.type) ? s.type : [s.type]).filter((t: unknown) => t !== 'null');
  return types.length === 1 ? types[0] : undefined;
}
/**
 * Splits a JSON schema into form fields and the names of properties a form cannot represent
 * (arrays, $ref, unions). Those keep their current value and stay editable as YAML.
 */
export function fields(schema: unknown, path: string[] = [], parentRequired = true): {
  fields: Field[];
  unsupported: string[];
} {
  const out: { fields: Field[]; unsupported: string[] } = {
    fields: [],
    unsupported: []
  };
  if (!isObject(schema) || !isObject(schema.properties)) return out;
  for (const [key, raw] of Object.entries(schema.properties)) {
    if (blocked.includes(key)) continue;
    const at = [...path, key],
      s = isObject(raw) ? raw : {},
      type = typeOf(s),
      required = parentRequired && !!schema.required?.includes?.(key);
    if (type === 'object' && isObject(s.properties) && path.length < 8) {
      const nested = fields(s, at, required);
      out.fields.push(...nested.fields);
      out.unsupported.push(...nested.unsupported);
    } else if (scalars.includes(type) && (!s.enum || Array.isArray(s.enum))) {
      out.fields.push({
        path: at,
        label: s.title ? `${s.title} (${at.join('.')})` : at.join('.'),
        description: typeof s.description === 'string' ? s.description : undefined,
        type,
        options: s.enum,
        required,
        fallback: s.default
      });
    } else out.unsupported.push(at.join('.'));
  }
  return out;
}
export const read = (values: Json, path: string[]) => path.reduce<any>((v, k) => isObject(v) && Object.hasOwn(v, k) ? v[k] : undefined, values);
/** Returns a copy with one value set, or removed (with emptied parents) when undefined. */
export function write(values: Json, [key, ...rest]: string[], value: unknown): Json {
  const next = {
    ...values
  };
  const child = rest.length ? write(isObject(values[key]) ? values[key] : {}, rest, value) : value;
  if (child === undefined || rest.length && value === undefined && !Object.keys(child as Json).length) delete next[key];
  else next[key] = child;
  return next;
}
/** Error for each field that is missing or malformed, keyed by dotted path. */
export function validate(list: Field[], values: Json) {
  const errors: Record<string, string> = {};
  for (const f of list) {
    const v = read(values, f.path),
      id = f.path.join('.');
    if (v === undefined || v === '') {
      if (f.required && f.fallback === undefined) errors[id] = 'Required';
    } else if (f.options ? !f.options.includes(v) : f.type === 'integer' ? !Number.isInteger(v) : typeof v !== f.type) errors[id] = f.options ? 'Choose one of the listed values' : `Enter a valid ${f.type}`;
  }
  return errors;
}
