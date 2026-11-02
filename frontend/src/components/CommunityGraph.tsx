"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { memoryAsset } from '@/lib/memory-api';
import type { CommunityEdge, CommunityNote } from '@/lib/evidence-notes';
import { EDGE_FONT, EDGE_LINE, LABEL_FONT, LABEL_LINE, layoutCommunity, wrap, type PlacedNode } from '@/lib/community-layout';
import { MMKG_STYLE } from '@/lib/graph-style';
import { GraphViewport } from './GraphViewport';
import type { PreviewImage } from './ImageLightbox';

type Point = { x: number; y: number };

function CommunityDialog({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.showModal();
    return () => { element?.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  return createPortal(<dialog ref={dialog} aria-label="Expanded background evidence" onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
    }} className="m-auto h-[92dvh] max-h-none w-[96vw] max-w-[1600px] overflow-hidden rounded-2xl border border-paper-line bg-white p-0 text-[#27272A] shadow-2xl backdrop:bg-black/45">
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-paper-line px-5 py-3">
        <h2 className="text-[14px] font-medium">Background evidence</h2>
        <button type="button" autoFocus onClick={onClose} className="rounded-lg border border-paper-line px-3 py-1.5 text-[12px] text-[#52525B] hover:bg-[#F4F4F5]">Close</button>
      </header>
      <div className="min-h-0 flex-1 p-3">{children}</div>
    </div>
  </dialog>, document.body);
}

export function CommunityGraph({ note, edges, crops, memoryId, onImage }: {
  note: CommunityNote; edges: CommunityEdge[];
  crops: Record<string, { image_id: string; crop_id: string }[]>;
  memoryId: string | null; onImage: (image: PreviewImage) => void;
}) {
  const markerId = useId().replace(/:/g, '');
  const [expanded, setExpanded] = useState(false);
  const kinds = useMemo(() => new Map(note.entities.map((node) => [node.id, node.kind])), [note]);
  // Association membership is displayed group → entity. This only changes its display direction.
  const layout = useMemo(() => layoutCommunity(note.entities, note.seeds, edges.map((edge) => {
    if (edge.kind !== 'association' && edge.relation !== 'associate with') return edge;
    const reverse = kinds.get(edge.subject) === 'entity' && kinds.get(edge.object) !== 'entity';
    return { ...edge, ...(reverse ? { subject: edge.object, object: edge.subject } : {}), directed: true };
  }), memoryId ? crops : {}), [note, edges, crops, memoryId, kinds]);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [moved, setMoved] = useState<Record<string, Point>>({});
  const drag = useRef<{ id: string; pointer: number; offset: Point; start: Point; travelled: boolean; crop: PreviewImage | null; selectable: boolean } | null>(null);
  const at = (node: PlacedNode): Point => moved[node.id] ?? node;
  const toSvg = (event: React.PointerEvent): Point | null => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  };
  function grab(event: React.PointerEvent<SVGGElement>, node: PlacedNode, crop: PreviewImage | null) {
    const point = toSvg(event);
    if (event.button !== 0 || !point) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const position = at(node);
    drag.current = { id: node.id, pointer: event.pointerId, offset: { x: position.x - point.x, y: position.y - point.y },
      start: { x: event.clientX, y: event.clientY }, travelled: false, selectable: node.kind === 'entity',
      crop: (event.target as Element).closest('[data-crop]') ? crop : null };
  }
  function follow(event: React.PointerEvent<SVGGElement>) {
    const active = drag.current, point = toSvg(event);
    if (!active || active.pointer !== event.pointerId || !point) return;
    if (Math.hypot(event.clientX - active.start.x, event.clientY - active.start.y) > 3) active.travelled = true;
    if (active.travelled) setMoved((old) => ({ ...old, [active.id]: { x: point.x + active.offset.x, y: point.y + active.offset.y } }));
  }
  function release(event: React.PointerEvent<SVGGElement>) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!active.travelled && active.crop) onImage(active.crop);
    else if (!active.travelled && active.selectable) setSelectedNode((old) => old === active.id ? null : active.id);
  }
  const viewHeight = Math.min(460, Math.max(300, layout.height + 40));
  const graph = (large: boolean) => <GraphViewport width={layout.width} height={layout.height} fit expanded={large} surface="plain"
    resetKey={note.entities.map((node) => node.id).join('|')} viewHeight={viewHeight}>
    {(scale) => <svg ref={svg} width={layout.width} height={layout.height} overflow="visible" role="img" aria-label="Background memory community">
      <defs><marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth={6 / scale} markerHeight={6 / scale} markerUnits="userSpaceOnUse" orient="auto-start-reverse">
        <path d="M0 0 L10 5 L0 10" fill="none" stroke={MMKG_STYLE.edgeStroke} strokeWidth="1.6" />
      </marker></defs>
      {layout.edges.map((edge) => {
        const a = at(edge.a), b = at(edge.b), active = selectedEdge === edge.key;
        const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy) || 1;
        const gap = Math.max(9, 2 / scale), bend = edge.bend;
        const control = { x: (a.x + b.x) / 2 - dy / distance * bend, y: (a.y + b.y) / 2 + dx / distance * bend };
        const startLength = Math.hypot(control.x - a.x, control.y - a.y) || 1;
        const endLength = Math.hypot(b.x - control.x, b.y - control.y) || 1;
        const start = { x: a.x + (control.x - a.x) / startLength * gap, y: a.y + (control.y - a.y) / startLength * gap };
        const end = { x: b.x - (b.x - control.x) / endLength * gap, y: b.y - (b.y - control.y) / endLength * gap };
        const path = edge.a.id === edge.b.id
          ? `M ${a.x + gap} ${a.y} C ${a.x + 55} ${a.y - 60} ${a.x - 55} ${a.y - 60} ${a.x - gap} ${a.y}`
          : `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`;
        const label = edge.a.id === edge.b.id ? { x: a.x, y: a.y - 45 } : { x: (a.x + 2 * control.x + b.x) / 4, y: (a.y + 2 * control.y + b.y) / 4 };
        return <g key={edge.key} role="button" tabIndex={0} aria-pressed={active} aria-label={edge.relation}
          data-community-edge={edge.key} data-arrow-source={edge.a.id} data-arrow-target={edge.b.id}
          className="group cursor-pointer outline-none" onPointerDown={(event) => { event.stopPropagation(); event.preventDefault(); }}
          onClick={() => setSelectedEdge((old) => old === edge.key ? null : edge.key)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); setSelectedEdge((old) => old === edge.key ? null : edge.key); }
            else if (event.key === 'Escape' && !expanded) { event.preventDefault(); setSelectedEdge(null); }
          }}>
          <title>{edge.title}</title>
          <path d={path} fill="none" stroke="transparent" strokeWidth={12 / scale} />
          <path d={path} fill="none" stroke={active ? '#D4881C' : MMKG_STYLE.edgeStroke}
            strokeWidth={(active ? 2.5 : MMKG_STYLE.edgeWidth) / scale} opacity={active ? 1 : MMKG_STYLE.edgeOpacity}
            markerEnd={edge.arrow === 'ab' ? `url(#${markerId})` : undefined} markerStart={edge.arrow === 'ba' ? `url(#${markerId})` : undefined} />
          <text className={`pointer-events-none ${active ? '' : 'opacity-0 group-hover:opacity-100 group-focus:opacity-100'}`}
            x={label.x} y={label.y - (edge.lines.length - 1) * EDGE_LINE / scale / 2} textAnchor="middle" dominantBaseline="middle"
            fontSize={EDGE_FONT / scale} fill={MMKG_STYLE.labelColor} stroke="white" strokeWidth={5 / scale} strokeLinejoin="round" paintOrder="stroke">
            {edge.lines.map((line, i) => <tspan key={i} x={label.x} dy={i ? EDGE_LINE / scale : 0}>{line}</tspan>)}
          </text>
        </g>;
      })}
      {layout.nodes.map((node) => {
        const { x, y } = at(node), active = selectedNode === node.id;
        const radius = Math.max(active ? 9 : 7, 1.4 / scale);
        const crop = node.kind === 'entity' && node.crop && memoryId
          ? { src: memoryAsset(memoryId, node.crop.image_id, node.crop.crop_id), caption: node.name } : null;
        const labelLines = active ? wrap(node.name, 320, LABEL_FONT) : node.lines;
        // Normal labels occupy the same world-space box used by the layout, so zooming
        // does not make their text grow outside its reserved space. Only selection expands.
        const labelScale = active ? scale : 1;
        return <g key={node.id} data-community-node={node.kind} data-community-node-id={node.id}
          className="cursor-grab outline-none active:cursor-grabbing" role={node.kind === 'entity' ? 'button' : undefined}
          tabIndex={node.kind === 'entity' ? 0 : undefined} aria-label={node.kind === 'entity' ? node.name : undefined}
          aria-pressed={node.kind === 'entity' ? active : undefined}
          onKeyDown={node.kind === 'entity' ? (event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedNode((old) => old === node.id ? null : node.id); }
          } : undefined}
          onPointerDown={(event) => grab(event, node, crop)} onPointerMove={follow} onPointerUp={release} onPointerCancel={() => { drag.current = null; }}>
          <title>{node.name}</title>
          {crop && scale >= 0.45 && <g data-crop role="button" tabIndex={0} aria-label={`Open visual reference for ${node.name}`}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onImage(crop); } }}>
            <rect x={x - 19 / scale} y={y - 39 / scale} width={38 / scale} height={28 / scale} rx={3 / scale} fill="white" stroke={MMKG_STYLE.nodeStroke} strokeWidth={1.3 / scale} />
            <image href={crop.src} x={x - 18 / scale} y={y - 38 / scale} width={36 / scale} height={26 / scale} preserveAspectRatio="xMidYMid meet" />
          </g>}
          <circle data-community-dot cx={x} cy={y} r={radius} fill={MMKG_STYLE.nodeFill} stroke={active ? '#D4881C' : MMKG_STYLE.nodeStroke} strokeWidth={(active ? 2 : 1.3) / scale} />
          <circle cx={x} cy={y} r={Math.max(11, 9 / scale)} fill="transparent" />
          <text x={x} y={y + radius + 8 / labelScale} textAnchor="middle" dominantBaseline="hanging"
            fontSize={LABEL_FONT / labelScale} fill={MMKG_STYLE.labelColor} stroke="white" strokeWidth={4 / labelScale} strokeLinejoin="round" paintOrder="stroke">
            {labelLines.map((line, i) => <tspan key={i} x={x} dy={i ? LABEL_LINE / labelScale : 0}>{line}</tspan>)}
          </text>
        </g>;
      })}
    </svg>}
  </GraphViewport>;
  return <div>
    <div className="mb-2 flex justify-end"><button type="button" aria-haspopup="dialog" onClick={() => setExpanded(true)}
      className="rounded-lg border border-paper-line bg-white px-3 py-1.5 text-[11px] text-[#52525B] hover:bg-[#F4F4F5]">Expand</button></div>
    <div style={expanded ? { height: viewHeight } : undefined}>{!expanded && graph(false)}</div>
    {expanded && <CommunityDialog onClose={() => setExpanded(false)}>{graph(true)}</CommunityDialog>}
  </div>;
}
