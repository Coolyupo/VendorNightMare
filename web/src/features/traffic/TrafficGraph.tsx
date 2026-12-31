import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  connected,
  type Breakpoint,
  type HighlightedPath,
  type NodeType,
  type Topology,
  type TopologyEdge,
  type TopologyNode,
} from './topology';

const COLUMN_TITLES: Record<number, string> = {
  [-1]: 'Source',
  0: 'Ingress',
  1: 'Service',
  2: 'Endpoints',
  3: 'Pod',
  4: 'NetworkPolicy',
};

const TYPE_LABELS: Record<NodeType, string> = {
  ingress: 'Ingress',
  service: 'Service',
  endpoints: 'Endpoints',
  pod: 'Pod',
  policy: 'NetworkPolicy',
};

function shortBreakpointLabel(bp: Breakpoint): string {
  switch (bp.kind) {
    case 'service-missing':
      return 'Missing Service';
    case 'port-missing':
      return 'Missing port';
    case 'no-matching-pods':
      return 'No matching Pods';
    case 'no-ready-endpoints':
      return 'No ready endpoints';
  }
}

function nodeAccessibleLabel(node: TopologyNode): string {
  const parts = [`${TYPE_LABELS[node.type]} ${node.name}`];
  if (node.details.length > 0) parts.push(node.details[0]);
  if (node.missing) parts.push('missing');
  if (node.breakpoints.length > 0) {
    parts.push(`Breakpoint: ${node.breakpoints.map(shortBreakpointLabel).join(', ')}`);
  }
  return parts.join(', ');
}

interface MeasuredEdge {
  edge: TopologyEdge;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  state: 'default' | 'highlighted' | 'dimmed' | 'broken' | 'allowed' | 'blocked' | 'undetermined';
}

export interface TrafficGraphProps {
  topology: Topology;
  selected: string | null;
  onSelect: (id: string | null) => void;
  highlightedPath?: HighlightedPath | null;
}

export function TrafficGraph({
  topology,
  selected,
  onSelect,
  highlightedPath = null,
}: TrafficGraphProps) {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef(new Map<string, HTMLButtonElement>());
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [measuredEdges, setMeasuredEdges] = useState<MeasuredEdge[]>([]);

  // Clear selection automatically when the selected node disappears from updated topology.
  useEffect(() => {
    if (selected && !topology.nodes.some((n) => n.id === selected)) {
      onSelect(null);
    }
  }, [selected, topology.nodes, onSelect]);

  // Esc clears graph selection from any focus position unless a dialog or menu is open.
  useEffect(() => {
    if (!selected) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open], [role="menu"]')) return;
      onSelect(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selected, onSelect]);

  const columns = useMemo(() => {
    const byColumn = new Map<number, TopologyNode[]>();
    for (const node of topology.nodes) {
      const bucket = byColumn.get(node.column);
      if (bucket) bucket.push(node);
      else byColumn.set(node.column, [node]);
    }
    const keys = [...byColumn.keys()].sort((a, b) => a - b);
    return keys.map((col) => ({
      column: col,
      title: COLUMN_TITLES[col] ?? `Stage ${col}`,
      nodes: byColumn.get(col)!,
    }));
  }, [topology.nodes]);

  // User selection takes precedence over highlightedPath.
  const activeSelection = useMemo(
    () => (selected && topology.nodes.some((n) => n.id === selected) ? connected(topology, selected) : null),
    [topology, selected],
  );

  const pathNodeSet = useMemo(
    () => (!activeSelection && highlightedPath ? new Set(highlightedPath.nodeIds) : null),
    [activeSelection, highlightedPath],
  );
  const pathEdgeSet = useMemo(
    () => (!activeSelection && highlightedPath ? new Set(highlightedPath.edgeIds) : null),
    [activeSelection, highlightedPath],
  );

  const visibleEdges = useMemo(() => {
    return topology.edges.filter((edge) => {
      if (edge.kind === 'flow') return true;
      if (activeSelection) return activeSelection.edgeIds.has(edge.id);
      if (pathEdgeSet) return pathEdgeSet.has(edge.id);
      return false;
    });
  }, [topology.edges, activeSelection, pathEdgeSet]);

  const getEdgeState = useCallback(
    (edge: TopologyEdge): MeasuredEdge['state'] => {
      if (activeSelection) {
        if (!activeSelection.edgeIds.has(edge.id)) return 'dimmed';
        return edge.broken ? 'broken' : 'highlighted';
      }
      if (pathEdgeSet && highlightedPath) {
        if (!pathEdgeSet.has(edge.id)) return 'dimmed';
        return highlightedPath.status.toLowerCase() as 'allowed' | 'blocked' | 'undetermined';
      }
      return edge.broken ? 'broken' : 'default';
    },
    [activeSelection, pathEdgeSet, highlightedPath],
  );

  const measure = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cRect = canvas.getBoundingClientRect();
    setCanvasSize({ width: canvas.scrollWidth, height: canvas.scrollHeight });

    const next: MeasuredEdge[] = [];
    for (const edge of visibleEdges) {
      const fromEl = nodeRefs.current.get(edge.from);
      const toEl = nodeRefs.current.get(edge.to);
      if (!fromEl || !toEl) continue;
      const fromRect = fromEl.getBoundingClientRect();
      const toRect = toEl.getBoundingClientRect();
      const leftToRight = fromRect.left <= toRect.left;
      const x1 = (leftToRight ? fromRect.right : fromRect.left) - cRect.left;
      const y1 = fromRect.top + fromRect.height / 2 - cRect.top;
      const x2 = (leftToRight ? toRect.left : toRect.right) - cRect.left;
      const y2 = toRect.top + toRect.height / 2 - cRect.top;
      next.push({ edge, x1, y1, x2, y2, state: getEdgeState(edge) });
    }
    setMeasuredEdges(next);
  }, [visibleEdges, getEdgeState]);

  useLayoutEffect(() => {
    measure();
  }, [measure, columns]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [measure]);

  const setNodeRef = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) nodeRefs.current.set(id, el);
    else nodeRefs.current.delete(id);
  };

  function nodeVisualState(node: TopologyNode): string {
    if (activeSelection) {
      if (node.id === selected) return 'selected';
      return activeSelection.nodeIds.has(node.id) ? 'highlighted' : 'dimmed';
    }
    if (pathNodeSet && highlightedPath) {
      return pathNodeSet.has(node.id)
        ? `path-${highlightedPath.status.toLowerCase()}`
        : 'dimmed';
    }
    return 'default';
  }

  return (
    <div
      className="traffic-scroll"
      role="region"
      aria-label="Traffic flow graph"
      tabIndex={0}
    >
      <div
        ref={canvasRef}
        className="traffic-canvas"
        style={{
          gridTemplateColumns: `repeat(${Math.max(columns.length, 1)}, minmax(168px, 1fr))`,
          // An extra Source column must widen the canvas, or the edges would be drawn outside it.
          minWidth: Math.max(960, columns.length * 200),
        }}
      >
        <svg
          className="traffic-edges"
          aria-hidden="true"
          width={canvasSize.width || 1}
          height={canvasSize.height || 1}
          viewBox={`0 0 ${canvasSize.width || 1} ${canvasSize.height || 1}`}
        >
          {measuredEdges.map(({ edge, x1, y1, x2, y2, state }) => {
            const midX = (x1 + x2) / 2;
            const d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
            return (
              <g key={edge.id} className={`traffic-edge traffic-edge-${state}`} data-edge-kind={edge.kind}>
                <path
                  d={d}
                  data-edge-id={edge.id}
                  data-from={edge.from}
                  data-to={edge.to}
                  data-x1={Math.round(x1)}
                  data-y1={Math.round(y1)}
                  data-x2={Math.round(x2)}
                  data-y2={Math.round(y2)}
                />
                {edge.label && (
                  <text x={midX} y={(y1 + y2) / 2 - 6} textAnchor="middle" className="traffic-edge-label">
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {columns.map((col) => (
          <div key={col.column} className="traffic-column" data-column={col.column}>
            <h3 className="traffic-column-title">{col.title}</h3>
            <div className="traffic-column-nodes">
              {col.nodes.map((node) => {
                const visualState = nodeVisualState(node);
                const isSelected = node.id === selected;
                const showPathStatus = !activeSelection && pathNodeSet?.has(node.id) && highlightedPath;
                return (
                  <button
                    key={node.id}
                    ref={setNodeRef(node.id)}
                    type="button"
                    className={`traffic-node traffic-node-${visualState}${node.missing ? ' traffic-node-missing' : ''}`}
                    data-node-id={node.id}
                    data-node-type={node.type}
                    data-state={visualState}
                    aria-pressed={isSelected}
                    aria-label={nodeAccessibleLabel(node)}
                    onClick={() => onSelect(isSelected ? null : node.id)}
                  >
                    <span className="traffic-node-kind">{TYPE_LABELS[node.type]}{node.simulated ? ' · Simulation' : ''}</span>
                    <span className="traffic-node-name">{node.name}</span>
                    {node.details.map((detail, idx) => (
                      <span key={idx} className="traffic-node-detail">
                        {detail}
                      </span>
                    ))}
                    {node.policies && node.policies.length > 0 && (
                      <span className="traffic-node-policies">
                        Policies: {node.policies.join(', ')}
                      </span>
                    )}
                    {showPathStatus && (
                      <span className={`traffic-path-badge traffic-path-${highlightedPath.status.toLowerCase()}`}>
                        {highlightedPath.status}
                      </span>
                    )}
                    {node.breakpoints.length > 0 && (
                      <span className="traffic-breakpoints">
                        {node.breakpoints.map((bp) => (
                          <span key={bp.kind} className="traffic-breakpoint-badge">
                            <svg
                              aria-hidden="true"
                              data-icon=""
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                              <path d="M12 9v4M12 17h.01" />
                            </svg>
                            {shortBreakpointLabel(bp)}
                          </span>
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
