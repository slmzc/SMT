"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePanZoom, ZoomButtons } from "./pan-zoom";
import { useT } from "@/components/lang";
import Link from "next/link";

/** A single flow edge between two nodes. */
export interface FlowEdge {
  from: string;
  to: string;
  amount: number;
  unit: string;
  label?: string;
  /** ISO date string. */
  at?: string;
  /** Edge type for color coding. */
  kind: "funding" | "transfer" | "token" | "other";
}

export interface FlowNodeInfo {
  address: string;
  label?: string;
  walletId?: string | null;
  /** Incoming total. */
  totalIn: number;
  /** Outgoing total. */
  totalOut: number;
  /** Layer/column position (0-based). */
  layer: number;
}

export interface FundFlowData {
  nodes: FlowNodeInfo[];
  edges: FlowEdge[];
  unit: string;
}

const COLORS: Record<FlowEdge["kind"], string> = {
  funding: "var(--good)",
  transfer: "var(--accent)",
  token: "var(--warn)",
  other: "var(--muted)",
};

const KIND_LABEL: Record<FlowEdge["kind"], string> = {
  funding: "First funding",
  transfer: "Transfer",
  token: "Token flow",
  other: "Other",
};

const PAD_X = 240;
const PAD_Y = 60;
const NODE_W = 160;
const NODE_MIN_H = 30;
const NODE_GAP = 16;

function short(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

function fmtAmount(n: number, unit: string): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M ${unit}`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K ${unit}`;
  if (n >= 1) return `${n.toFixed(2)} ${unit}`;
  return `${n.toFixed(4)} ${unit}`;
}

/** Layout nodes into Sankey layers. */
function layoutNodes(data: FundFlowData): { x: number; y: number; w: number; h: number; node: FlowNodeInfo }[] {
  const layers = new Map<number, FlowNodeInfo[]>();
  for (const n of data.nodes) {
    const list = layers.get(n.layer) ?? [];
    list.push(n);
    layers.set(n.layer, list);
  }
  const maxLayer = Math.max(0, ...layers.keys());
  const maxFlow = Math.max(1, ...data.nodes.map((n) => Math.max(n.totalIn, n.totalOut)));
  const result: { x: number; y: number; w: number; h: number; node: FlowNodeInfo }[] = [];

  for (let l = 0; l <= maxLayer; l++) {
    const col = layers.get(l) ?? [];
    const x = PAD_X / 2 + l * PAD_X;
    let y = PAD_Y;
    for (const node of col) {
      const h = Math.max(NODE_MIN_H, Math.round((Math.max(node.totalIn, node.totalOut) / maxFlow) * 120));
      result.push({ x, y, w: NODE_W, h, node });
      y += h + NODE_GAP;
    }
  }
  return result;
}

/** Interactive Sankey-style fund flow diagram. */
export function FundFlowDiagram({ data }: { data: FundFlowData }) {
  const t = useT();
  const [hovered, setHovered] = useState<string | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<FlowEdge | null>(null);
  const [kindFilter, setKindFilter] = useState<Set<FlowEdge["kind"]>>(new Set(["funding", "transfer", "token", "other"]));

  const layout = useMemo(() => layoutNodes(data), [data]);
  const posMap = useMemo(() => {
    const m = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const item of layout) m.set(item.node.address, item);
    return m;
  }, [layout]);

  const maxX = Math.max(400, ...layout.map((l) => l.x + l.w)) + PAD_X / 2;
  const maxY = Math.max(300, ...layout.map((l) => l.y + l.h)) + PAD_Y;
  const pz = usePanZoom(maxX, maxY);

  const visibleEdges = data.edges.filter((e) => kindFilter.has(e.kind));

  // Build edge paths
  const edgePaths = visibleEdges.map((edge) => {
    const fromPos = posMap.get(edge.from);
    const toPos = posMap.get(edge.to);
    if (!fromPos || !toPos) return null;
    const x1 = fromPos.x + fromPos.w;
    const y1 = fromPos.y + fromPos.h / 2;
    const x2 = toPos.x;
    const y2 = toPos.y + toPos.h / 2;
    const mx = (x1 + x2) / 2;
    const path = `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
    const maxAmount = Math.max(1, ...data.edges.map((e) => e.amount));
    const thickness = Math.max(2, Math.min(16, (edge.amount / maxAmount) * 16));
    return { edge, path, thickness, x1, y1, x2, y2, mx };
  }).filter(Boolean) as Array<{ edge: FlowEdge; path: string; thickness: number; x1: number; y1: number; x2: number; y2: number; mx: number }>;

  const toggleKind = (k: FlowEdge["kind"]) => {
    setKindFilter((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
  };

  return (
    <div className="card card-pad space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-medium text-muted">{t("Filter")}:</span>
        {(Object.entries(KIND_LABEL) as [FlowEdge["kind"], string][]).map(([k, label]) => (
          <label key={k} className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={kindFilter.has(k)}
              onChange={() => toggleKind(k)}
              className="accent-accent"
            />
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: COLORS[k] }} />
            <span>{t(label)}</span>
          </label>
        ))}
      </div>

      <div ref={pz.box} className="relative overflow-hidden rounded-xl border border-line/40 bg-bg">
        <svg
          ref={pz.svg}
          viewBox={`0 0 ${maxX} ${maxY}`}
          className="w-full"
          style={{ minHeight: 320, maxHeight: 600 }}
        >
          <defs>
            <marker id="ff-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="var(--accent)" opacity="0.5" />
            </marker>
          </defs>

          <rect width={maxX} height={maxY} fill="transparent" className="cursor-grab" {...pz.background} />
          <g transform={pz.transform}>

          {/* Edges */}
          {edgePaths.map((ep, i) => {
            const isHov = hoveredEdge === ep.edge;
            const dimmed = hovered && ep.edge.from !== hovered && ep.edge.to !== hovered;
            return (
              <g key={i}>
                <path
                  d={ep.path}
                  fill="none"
                  stroke={COLORS[ep.edge.kind]}
                  strokeWidth={ep.thickness}
                  opacity={dimmed ? 0.1 : isHov ? 0.9 : 0.4}
                  strokeLinecap="round"
                  markerEnd="url(#ff-arrow)"
                  className="transition-opacity"
                  onMouseEnter={() => setHoveredEdge(ep.edge)}
                  onMouseLeave={() => setHoveredEdge(null)}
                  style={{ cursor: "pointer" }}
                />
                {/* Amount label on edge */}
                {!dimmed && ep.thickness >= 4 && (
                  <text
                    x={ep.mx}
                    y={(ep.y1 + ep.y2) / 2 - ep.thickness / 2 - 3}
                    textAnchor="middle"
                    className="fill-muted pointer-events-none"
                    style={{ fontSize: 9 }}
                  >
                    {fmtAmount(ep.edge.amount, ep.edge.unit)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {layout.map((item) => {
            const isHov = hovered === item.node.address;
            const dimmed = hovered && !isHov && !visibleEdges.some((e) => (e.from === hovered && e.to === item.node.address) || (e.to === hovered && e.from === item.node.address));
            const displayLabel = item.node.label || short(item.node.address);
            return (
              <g
                key={item.node.address}
                onMouseEnter={() => setHovered(item.node.address)}
                onMouseLeave={() => setHovered(null)}
                style={{ cursor: "pointer" }}
              >
                <rect
                  x={item.x}
                  y={item.y}
                  width={item.w}
                  height={item.h}
                  rx={8}
                  className={`transition-opacity ${dimmed ? "opacity-20" : ""}`}
                  fill={isHov ? "var(--accent)" : "var(--raised)"}
                  stroke={isHov ? "var(--accent)" : "var(--line)"}
                  strokeWidth={1.5}
                  opacity={isHov ? 0.9 : 0.8}
                />
                <text
                  x={item.x + item.w / 2}
                  y={item.y + item.h / 2 - 2}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className={`pointer-events-none fill-fg ${dimmed ? "opacity-20" : ""}`}
                  style={{ fontSize: 10, fontWeight: 600 }}
                >
                  {displayLabel}
                </text>
                <text
                  x={item.x + item.w / 2}
                  y={item.y + item.h / 2 + 10}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className={`pointer-events-none fill-muted ${dimmed ? "opacity-20" : ""}`}
                  style={{ fontSize: 8 }}
                >
                  {item.node.totalIn > 0 ? `↓${fmtAmount(item.node.totalIn, data.unit)}` : ""}
                  {item.node.totalIn > 0 && item.node.totalOut > 0 ? " " : ""}
                  {item.node.totalOut > 0 ? `↑${fmtAmount(item.node.totalOut, data.unit)}` : ""}
                </text>
              </g>
            );
          })}
          </g>
        </svg>
        <ZoomButtons zoom={pz.zoom} reset={pz.reset} fullscreen={pz.fullscreen} />
      </div>

      {/* Tooltip for hovered edge */}
      {hoveredEdge && (
        <div className="text-xs text-muted space-x-3">
          <span className="font-medium text-fg">{t(KIND_LABEL[hoveredEdge.kind])}</span>
          <span>{short(hoveredEdge.from)} → {short(hoveredEdge.to)}</span>
          <span className="tabular-nums">{fmtAmount(hoveredEdge.amount, hoveredEdge.unit)}</span>
          {hoveredEdge.at && <span>{new Date(hoveredEdge.at).toLocaleDateString()}</span>}
        </div>
      )}
    </div>
  );
}
