import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, identify } from '../../api/client';
import { claimVolume, describeValue, podsUsingClaim } from './data';
import { describeSecretError, fetchSecretRows, parseSecretTable, readSecret, secretTableAccept } from './secretList';

vi.stubGlobal('window', new EventTarget());
afterEach(() => { identify(null); vi.unstubAllGlobals(); vi.stubGlobal('window', new EventTarget()); });

const columns = ['Name', 'Type', 'Data', 'Age'].map(name => ({ name }));
const table = (rows: unknown[], metadata = {}) => ({ kind: 'Table', apiVersion: 'meta.k8s.io/v1', columnDefinitions: columns, rows, metadata });
const row = (name: string) => ({ cells: [name, 'Opaque', 2, '5d'], object: null });

it('requests only the projection, follows pages and fills in the namespace', async () => {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async url => Response.json(url.includes('continue=') ? table([row('b')]) : table([row('a')], { continue: 'next/1' })));
  vi.stubGlobal('fetch', fetch);
  expect(await fetchSecretRows('team-a')).toEqual(['a', 'b'].map(name => ({ metadata: { name, namespace: 'team-a' }, type: 'Opaque', keys: 2, age: '5d' })));
  expect(fetch.mock.calls.map(([url]) => url.split('/secrets')[1])).toEqual(['?includeObject=None', '?includeObject=None&continue=next%2F1']);
  for (const [, init] of fetch.mock.calls) expect((init!.headers as Record<string, string>).Accept).toBe(secretTableAccept);
});

it.each([
  ['a complete Secret list', { kind: 'SecretList', apiVersion: 'v1', items: [{ metadata: { name: 'a' }, data: { key: 'c2VjcmV0' } }] }],
  ['a row with its object', table([{ ...row('a'), object: { data: { key: 'c2VjcmV0' } } }])],
  ['a table without the expected columns', { ...table([]), columnDefinitions: [{ name: 'Name' }] }],
  ['an empty response', null]
])('rejects %s', (_label, payload) => {
  expect(() => parseSecretTable(payload, 'team-a')).toThrow('safe Secret list format');
});

it('does not retry with another format after 406 and stops on a repeated page token', async () => {
  const refused = vi.fn(async () => Response.json({ message: 'Not acceptable' }, { status: 406 }));
  vi.stubGlobal('fetch', refused);
  await expect(fetchSecretRows('team-a')).rejects.toMatchObject({ status: 406 });
  expect(refused).toHaveBeenCalledTimes(1);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(table([row('a')], { continue: 'same' }))));
  await expect(fetchSecretRows('team-a')).rejects.toThrow('could not be completed');
});

it('reads one Secret outside the HTTP cache and never repeats server text in errors', async () => {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ data: {} }));
  vi.stubGlobal('fetch', fetch);
  await readSecret('team-a', 'one');
  expect(fetch.mock.calls[0][0]).toMatch(/\/namespaces\/team-a\/secrets\/one$/);
  expect(fetch.mock.calls[0][1]!.cache).toBe('no-store');
  for (const error of [new ApiError(422, 'invalid: hunter2'), new ApiError(500, 'hunter2'), new Error('hunter2')]) {
    expect(describeSecretError(error)).not.toContain('hunter2');
  }
});

it('decodes text strictly and reports only the size of binary values', () => {
  const encode = (...bytes: number[]) => btoa(String.fromCharCode(...bytes));
  expect(describeValue(btoa('line 1\nline 2\t'))).toEqual({ kind: 'text', text: 'line 1\nline 2\t' });
  expect(describeValue(encode(0xe4, 0xb8, 0xad))).toEqual({ kind: 'text', text: '中' });
  expect(describeValue('')).toEqual({ kind: 'text', text: '' });
  expect(describeValue(encode(0xff, 0xfe, 0x41))).toEqual({ kind: 'binary', size: 3 });
  expect(describeValue(encode(0x41, 0))).toEqual({ kind: 'binary', size: 2 });
  expect(describeValue('*not base64*')).toEqual({ kind: 'invalid' });
});

it('matches running pods to a claim in its own namespace and hides an unbound volume name', () => {
  const claim = { metadata: { name: 'data', namespace: 'team-a' }, spec: { volumeName: 'pv' }, status: { phase: 'Pending' } };
  const pod = (name: string, namespace: string, phase: string, volumes: any[]) => ({ metadata: { name, namespace }, spec: { volumes }, status: { phase } });
  const mount = [{ name: 'v', persistentVolumeClaim: { claimName: 'data' } }];
  expect(podsUsingClaim(claim, [
    pod('used', 'team-a', 'Running', mount), pod('done', 'team-a', 'Succeeded', mount),
    pod('elsewhere', 'team-b', 'Running', mount), pod('unrelated', 'team-a', 'Running', [{ name: 'v' }])
  ]).map(item => item.metadata.name)).toEqual(['used']);
  expect(claimVolume(claim)).toBeUndefined();
  expect(claimVolume({ ...claim, status: { phase: 'Bound' } })).toBe('pv');
});
