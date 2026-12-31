// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { TrafficGraph } from './TrafficGraph';
import type { HighlightedPath, Topology } from './topology';

afterEach(() => {
  cleanup();
});

function sampleTopology(): Topology {
  return {
    nodes: [
      {
        id: 'ingress/web/web.example/',
        type: 'ingress',
        column: 0,
        name: 'web',
        namespace: 'team-a',
        details: ['web.example/'],
        breakpoints: [],
      },
      {
        id: 'service/web',
        type: 'service',
        column: 1,
        name: 'web',
        namespace: 'team-a',
        details: ['80/TCP → 8080'],
        breakpoints: [],
      },
      {
        id: 'service/other',
        type: 'service',
        column: 1,
        name: 'other',
        namespace: 'team-a',
        details: ['9090/TCP'],
        breakpoints: [],
      },
      {
        id: 'endpoints/web-eps',
        type: 'endpoints',
        column: 2,
        name: 'web-eps',
        namespace: 'team-a',
        details: ['1/1 ready'],
        breakpoints: [],
      },
      {
        id: 'pod/web-0',
        type: 'pod',
        column: 3,
        name: 'web-0',
        namespace: 'team-a',
        details: ['10.0.0.10'],
        breakpoints: [],
        policies: ['allow-web'],
      },
      {
        id: 'policy/allow-web',
        type: 'policy',
        column: 4,
        name: 'allow-web',
        namespace: 'team-a',
        details: ['Ingress', 'app=web'],
        breakpoints: [],
      },
    ],
    edges: [
      { id: 'e1', from: 'ingress/web/web.example/', to: 'service/web', kind: 'flow', label: '80' },
      { id: 'e2', from: 'service/web', to: 'endpoints/web-eps', kind: 'flow' },
      { id: 'e3', from: 'endpoints/web-eps', to: 'pod/web-0', kind: 'flow', ready: true },
      { id: 'e4', from: 'pod/web-0', to: 'policy/allow-web', kind: 'policy' },
    ],
  };
}

function StatefulGraph({
  topology,
  highlightedPath,
}: {
  topology: Topology;
  highlightedPath?: HighlightedPath | null;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <TrafficGraph
      topology={topology}
      selected={selected}
      onSelect={setSelected}
      highlightedPath={highlightedPath}
    />
  );
}

describe('TrafficGraph', () => {
  it('selects a node, highlights upstream/downstream, dims unrelated nodes, and clears on re-click or Escape', () => {
    render(<StatefulGraph topology={sampleTopology()} />);

    const svcWeb = screen.getByRole('button', { name: /Service web/ });
    const svcOther = screen.getByRole('button', { name: /Service other/ });
    const podWeb = screen.getByRole('button', { name: /Pod web-0/ });

    // Policy names are visible on pods even before selection
    expect(podWeb.textContent).toContain('Policies: allow-web');

    // Click Service web -> selected, upstream/downstream highlighted, unrelated Service other dimmed
    fireEvent.click(svcWeb);
    expect(svcWeb.getAttribute('aria-pressed')).toBe('true');
    expect(svcWeb.getAttribute('data-state')).toBe('selected');
    expect(podWeb.getAttribute('data-state')).toBe('highlighted');
    expect(svcOther.getAttribute('data-state')).toBe('dimmed');

    // Click again -> deselects
    fireEvent.click(svcWeb);
    expect(svcWeb.getAttribute('aria-pressed')).toBe('false');
    expect(svcOther.getAttribute('data-state')).toBe('default');

    // Select again and press Escape from anywhere -> clears selection
    fireEvent.click(svcWeb);
    expect(svcWeb.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(svcWeb.getAttribute('aria-pressed')).toBe('false');
  });

  it('ignores Escape when an open dialog or menu is present', () => {
    const onSelect = vi.fn();
    render(
      <>
        <dialog open>Open modal</dialog>
        <TrafficGraph topology={sampleTopology()} selected="service/web" onSelect={onSelect} />
      </>,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('supports highlightedPath and externally injected source nodes, with user selection taking precedence', () => {
    const base = sampleTopology();
    const withExternalSource: Topology = {
      nodes: [
        {
          id: 'pod/other-ns/client-0',
          type: 'pod',
          column: -1,
          name: 'client-0',
          namespace: 'other-ns',
          details: ['External source'],
          breakpoints: [],
        },
        ...base.nodes,
      ],
      edges: [
        { id: 'sim-0', from: 'pod/other-ns/client-0', to: 'service/web', kind: 'flow' },
        ...base.edges,
      ],
    };

    const path: HighlightedPath = {
      nodeIds: ['pod/other-ns/client-0', 'service/web', 'endpoints/web-eps', 'pod/web-0'],
      edgeIds: ['sim-0', 'e2', 'e3'],
      status: 'Blocked',
    };

    render(<StatefulGraph topology={withExternalSource} highlightedPath={path} />);

    const externalNode = screen.getByRole('button', { name: /Pod client-0/ });
    const svcWeb = screen.getByRole('button', { name: /Service web/ });
    const svcOther = screen.getByRole('button', { name: /Service other/ });

    expect(externalNode.getAttribute('data-state')).toBe('path-blocked');
    expect(svcWeb.getAttribute('data-state')).toBe('path-blocked');
    expect(svcWeb.textContent).toContain('Blocked');
    expect(svcOther.getAttribute('data-state')).toBe('dimmed');

    // Manual selection overrides highlightedPath
    fireEvent.click(svcOther);
    expect(svcOther.getAttribute('data-state')).toBe('selected');
    expect(svcWeb.getAttribute('data-state')).toBe('dimmed');
  });
});
