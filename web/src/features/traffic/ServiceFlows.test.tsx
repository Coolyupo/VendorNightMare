// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ServiceFlows, serviceFlows } from './ServiceFlows';
import { buildTopology } from './topology';
import type { EndpointEntry, TrafficSnapshot } from './resources';

afterEach(cleanup);

const loaded = <T,>(items: T[]) => ({ loaded: true, items });
const meta = (name: string) => ({ name, namespace: 'team-a', uid: 'uid-' + name });
const service = (name: string) => ({ metadata: meta(name), spec: { ports: [{ port: 80 }] } });
const slice = (name: string, owner: string, endpoints: EndpointEntry[]) => ({
  metadata: { ...meta(name), labels: { 'kubernetes.io/service-name': owner } }, ports: [{ port: 8080 }], endpoints,
});
const endpoint = (pod: string, ready = true): EndpointEntry => ({
  addresses: ['10.0.0.1'], conditions: { ready }, targetRef: { kind: 'Pod', name: pod, namespace: 'team-a' },
});

function topology() {
  return buildTopology({
    ingresses: loaded([{ metadata: meta('site'), spec: { defaultBackend: { service: { name: 'ghost', port: { number: 80 } } } } }]),
    services: loaded([service('api'), service('bare'), service('external'), service('web')]),
    endpointSlices: loaded([
      slice('api-1', 'api', [endpoint('api-pod-0'), endpoint('api-pod-1', false)]),
      slice('api-2', 'api', [endpoint('api-pod-2')]),
      slice('external-1', 'external', [{ addresses: ['192.0.2.10'] }]),
      slice('web-1', 'web', [endpoint('web-pod', false)]),
    ]),
    pods: loaded(['api-pod-0', 'api-pod-1', 'api-pod-2', 'web-pod'].map((name) => ({ metadata: meta(name), status: { phase: 'Running' } }))),
    networkPolicies: loaded([{ metadata: meta('all'), spec: { podSelector: {} } }]),
  } as TrafficSnapshot);
}
const flow = (name: string) => within(document.querySelector<HTMLElement>(`[data-flow="${name}"]`)!);
const names = () => [...document.querySelectorAll<HTMLElement>('[data-flow]')].map((node) => node.dataset.flow);

it('groups every EndpointSlice and Pod of a Service and ignores policy edges', () => {
  const flows = serviceFlows(topology());
  expect(flows.map((item) => item.service.name)).toEqual(['api', 'bare', 'external', 'web', 'ghost']);
  expect(flows[0].slices.map((item) => item.pods.map((pod) => [pod.node.name, pod.ready]))).toEqual([
    [['api-pod-0', true], ['api-pod-1', false]], [['api-pod-2', true]],
  ]);
});

it('shows unready, external and missing backends', () => {
  render(<ServiceFlows topology={topology()} endpointsLoaded />);
  expect(names()).toEqual(['api', 'bare', 'external']);
  expect(flow('api').getByText('Partly ready')).toBeTruthy();
  expect(flow('api').getAllByText('Not ready')).toHaveLength(1);
  expect(flow('bare').getByText('No EndpointSlice for this Service.')).toBeTruthy();
  expect(flow('external').getByText(/192\.0\.2\.10 \(Ready\)/)).toBeTruthy();
  expect(flow('external').getByText('No Pod is referenced.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(names()).toEqual(['web', 'ghost']);
  expect(flow('web').getByText('No ready endpoints')).toBeTruthy();
  expect(flow('ghost').getByText('Missing')).toBeTruthy();
});

it('filters by Service or Pod name from page 1', () => {
  render(<ServiceFlows topology={topology()} endpointsLoaded />);
  const filter = (value: string) => fireEvent.change(screen.getByLabelText('Filter services or pods'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  filter('POD-2');
  expect(names()).toEqual(['api']);
  filter('');
  expect(names()).toEqual(['api', 'bare', 'external']);
  filter('nothing');
  expect(screen.getByText('No service flows match the current filter.')).toBeTruthy();
});
