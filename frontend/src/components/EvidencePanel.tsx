"use client";

import { useId, useMemo, useRef, useState } from 'react';
import type { EvidenceKind } from '@/lib/mock';
import { memoryAsset } from '@/lib/memory-api';
import { buildNotes, noteDate, type CommunityEdge, type CommunityNote, type EvidenceTurn, type FactualNote, type RetrievalEvidence } from '@/lib/evidence-notes';
import { EDGE_FONT, EDGE_LINE, LABEL_FONT, LABEL_LINE, layoutCommunity, type PlacedNode } from '@/lib/community-layout';
import { GraphViewport } from './GraphViewport';
import { ImageLightbox, type PreviewImage } from './ImageLightbox';

type NoteEvents = { highlighted: boolean; onHover: (id: string | null) => void; onImage: (image: PreviewImage) => void };

function TurnBody({ turn, memoryId, shown, onImage }: { turn: EvidenceTurn; memoryId: string | null; shown: Set<string>; onImage: (image: PreviewImage) => void }) {
  return <>
    <div className="space-y-2 text-[12px] leading-[1.65]">{turn.messages.map((message) => {
      const user = message.role === 'user';
      return <div key={message.role} className="flex items-start gap-2">
        <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[8px] font-semibold ${user ? 'bg-[#DADCD5] text-[#606A68]' : 'bg-[#E7DFCE] text-[#8F764E]'}`} title={message.speaker}>{message.speaker.slice(0, 1).toUpperCase()}</span>
        <p className={`min-w-0 whitespace-pre-line break-words ${user ? 'text-[#344352]' : 'text-[#747D80]'}`}>{message.text}</p>
      </div>;
    })}</div>
    {!!turn.images.length && <div className="ml-6 mt-3 space-y-2">{turn.images.map((image) => {
      const showImage = !!memoryId && image.stored && shown.has(image.id);
      const src = showImage ? memoryAsset(memoryId!, image.id) : '';
      return <figure key={image.id} data-evidence-image={image.id} className="space-y-1.5">
        {showImage && <button type="button" aria-label="Open conversation image" onClick={() => onImage({ src, caption: image.caption || "Conversation image" })} className="block w-full overflow-hidden rounded-lg border border-[#D9D5CB] bg-[#E9E5DD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#D0CECB]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={image.caption || "Conversation image"} loading="lazy" className="h-44 w-full object-contain" />
        </button>}
        <figcaption className="text-[10px] leading-relaxed text-[#74766E]"><span className="mr-1 font-medium text-[#91764C]">Image</span>{image.caption ? ` · ${image.caption}` : ''}</figcaption>
      </figure>;
    })}</div>}
  </>;
}

function ConversationNote({ note, evidence, memoryId, highlighted, onHover, onImage }: { note: FactualNote; evidence: RetrievalEvidence; memoryId: string | null } & NoteEvents) {
  const first = note.turns[0], last = note.turns[note.turns.length - 1];
  const shown = new Set([...evidence.factual.retrieved_images, ...evidence.factual.images.map((hit) => hit.image_id)]);
  return <article id={`ev-${note.id}`} data-evidence-note={note.id} data-used-in-answer={note.used} onMouseEnter={() => onHover(note.id)} onMouseLeave={() => onHover(null)} className={`overflow-hidden rounded-xl border bg-[#F5F2EB] text-[#293444] shadow-sm ${highlighted ? 'border-[#C57D52] ring-2 ring-[#C57D52]/20' : 'border-[#D5D3CD]'}`}>
    <header className="border-b border-[#DCDAD3] px-4 pb-3 pt-4">
      <div className="mb-2 flex items-center justify-between gap-2 text-[10px]"><span className="rounded bg-[#DCE8ED] px-2 py-0.5 font-mono font-semibold text-[#476477]">{note.id} · Conversation</span></div>
      <p className="mt-2 text-[10px] text-[#747D83]"><time dateTime={first.date}>{noteDate(first.date)}</time>{last.date !== first.date ? ` – ${noteDate(last.date)}` : ''}</p>
    </header>
    <div className="px-4 py-1">{note.turns.map((turn) => {
      const direct = !!(turn.factRanks.length || turn.imageRanks.length || turn.reasons?.some((r) => r.kind !== 'neighbor'));
      return <section key={turn.id} data-provenance-turn={turn.id} className="border-b border-[#DEDDD6] py-3 last:border-0">
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[9px]"><span className={`mr-auto font-mono ${direct ? 'text-[#4C6576]' : 'text-[#797F78]'}`}>{turn.date.slice(0, 10)}</span>
          {turn.factRanks.map((rank) => <span key={`f${rank}`} title={evidence.factual.facts[rank - 1]?.text} className="rounded bg-[#DEE9EF] px-1.5 py-0.5 text-[#49697E]">Fact #{rank}</span>)}
          {turn.imageRanks.map((rank) => <span key={`i${rank}`} className="rounded bg-[#EEE0CA] px-1.5 py-0.5 text-[#8C6938]">Image #{rank}</span>)}
          {!turn.factRanks.length && !turn.imageRanks.length && turn.reasons?.some((r) => r.kind === 'image_alignment' || r.kind === 'image') && <span className="rounded bg-[#EEE0CA] px-1.5 py-0.5 text-[#8C6938]">Linked image</span>}
          {!direct && <span className="text-[#7E837A]">Context</span>}
        </div>
        <TurnBody turn={turn} memoryId={memoryId} shown={shown} onImage={onImage} />
      </section>;
    })}</div>
  </article>;
}

type Point = { x: number; y: number };

function CommunityGraph({ note, edges, crops, memoryId, onImage }: { note: CommunityNote; edges: CommunityEdge[]; crops: Record<string, { image_id: string; crop_id: string }[]>; memoryId: string | null; onImage: (image: PreviewImage) => void }) {
  const markerId = useId().replace(/:/g, '');
  // Membership arrows communicate group → entity; the inference graph stays undirected.
  const layout = useMemo(() => layoutCommunity(note.entities, note.seeds,
    edges.map((edge) => edge.kind === 'association' || edge.relation === 'associate with' ? { ...edge, directed: true } : edge),
    memoryId ? crops : {}), [note, edges, crops, memoryId]);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  // Nodes can be dragged; edges and labels follow. A click on a thumbnail (no drag) opens the image.
  const svg = useRef<SVGSVGElement>(null);
  const [moved, setMoved] = useState<Record<string, Point>>({});
  const drag = useRef<{ id: string; pointer: number; offset: Point; start: Point; travelled: boolean; crop: PreviewImage | null } | null>(null);
  const at = (node: PlacedNode): Point => moved[node.id] ?? node;
  const toSvg = (event: React.PointerEvent): Point | null => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return null;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: p.x, y: p.y };
  };
  function grab(event: React.PointerEvent<SVGGElement>, node: PlacedNode, crop: PreviewImage | null) {
    const p = toSvg(event);
    if (event.button !== 0 || !p) return;
    event.stopPropagation();                         // the canvas pans only from empty space
    event.currentTarget.setPointerCapture(event.pointerId);
    const pos = at(node);
    drag.current = { id: node.id, pointer: event.pointerId, offset: { x: pos.x - p.x, y: pos.y - p.y }, start: { x: event.clientX, y: event.clientY },
      travelled: false, crop: (event.target as Element).closest('[data-crop]') ? crop : null };
  }
  function follow(event: React.PointerEvent<SVGGElement>) {
    const d = drag.current, p = toSvg(event);
    if (!d || d.pointer !== event.pointerId || !p) return;
    if (Math.hypot(event.clientX - d.start.x, event.clientY - d.start.y) > 3) d.travelled = true;
    if (d.travelled) setMoved((old) => ({ ...old, [d.id]: { x: p.x + d.offset.x, y: p.y + d.offset.y } }));
  }
  function release(event: React.PointerEvent<SVGGElement>) {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    drag.current = null;
    if (!d.travelled && d.crop) onImage(d.crop);
  }
  return <GraphViewport width={layout.width} height={layout.height} fit resetKey={note.entities.map((e) => e.id).join('|')} viewHeight={Math.min(460, Math.max(260, layout.height + 40))}>
    <svg ref={svg} width={layout.width} height={layout.height} overflow="visible" role="img" aria-label="ECHO community: entities, episodes, segments and their connections">
      <defs><marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10" fill="none" stroke="#9AA4AD" strokeWidth="1.6" /></marker></defs>
      {layout.edges.map((edge) => {
        const a = at(edge.a), b = at(edge.b);
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, gap = 8;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const association = edge.lines.join(" ") === "associate with";
        return <g key={edge.key} className="group cursor-pointer" style={{ outline: "none" }} tabIndex={association ? 0 : undefined}
          role={association ? "button" : undefined} aria-pressed={association ? selectedEdge === edge.key : undefined}
          aria-label={association ? edge.title : undefined} data-edge-kind={association ? "association" : "fact"}
          data-arrow-target={association ? (edge.a.kind === 'entity' ? edge.a.id : edge.b.id) : undefined}
          onPointerDown={association ? (event) => { event.stopPropagation(); event.preventDefault(); } : undefined}
          onClick={association ? () => setSelectedEdge((old) => old === edge.key ? null : edge.key) : undefined}
          onKeyDown={association ? (event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); setSelectedEdge((old) => old === edge.key ? null : edge.key); }
            else if (event.key === 'Escape') { event.stopPropagation(); setSelectedEdge(null); }
          } : undefined}>
          <title>{edge.title}</title>
          {association && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth="12" />}
          <line x1={a.x + dx / d * gap} y1={a.y + dy / d * gap} x2={b.x - dx / d * gap} y2={b.y - dy / d * gap} stroke={association && selectedEdge === edge.key ? '#8D6E52' : '#9AA4AD'} strokeWidth={association && selectedEdge === edge.key ? 1.8 : 1.2}
            markerEnd={edge.arrow === 'ab' ? `url(#${markerId})` : undefined} markerStart={edge.arrow === 'ba' ? `url(#${markerId})` : undefined} />
          <text className={association && selectedEdge !== edge.key ? "pointer-events-none opacity-0 group-hover:opacity-100 group-focus:opacity-100" : "pointer-events-none"} x={mx} y={my - (edge.lines.length - 1) * EDGE_LINE / 2} textAnchor="middle" dominantBaseline="middle" fontSize={EDGE_FONT} fill="#4B5560" stroke="#F2F2F3" strokeWidth="4" strokeLinejoin="round" paintOrder="stroke">
            {edge.lines.map((line, i) => <tspan key={i} x={mx} dy={i ? EDGE_LINE : 0}>{line}</tspan>)}
          </text></g>;
      })}
      {layout.nodes.map((node) => {
        const { x, y } = at(node);
        const crop = node.crop && memoryId ? { src: memoryAsset(memoryId, node.crop.image_id, node.crop.crop_id), caption: `${node.name} · region of image ${node.crop.image_id}` } : null;
        return <g key={node.id} data-community-node={node.kind} data-community-node-id={node.id} className="cursor-grab active:cursor-grabbing" onPointerDown={(event) => grab(event, node, crop)} onPointerMove={follow} onPointerUp={release} onPointerCancel={() => { drag.current = null; }}>
          <title>{`${node.name} · score ${node.score.toFixed(3)}${node.seed ? ' · seed' : ''}`}</title>
          {crop && <g data-crop role="button" tabIndex={0} aria-label={`Open visual reference for ${node.name}`} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onImage(crop); } }} className="outline-none focus-visible:opacity-70">
            <rect x={x - 15} y={y - 35} width="30" height="24" rx="3" fill="#E9E5DD" stroke={node.seed ? '#E8A33D' : '#D8BA83'} />
            <image href={crop.src} x={x - 14} y={y - 34} width="28" height="22" preserveAspectRatio="xMidYMid meet" />
          </g>}
          {node.kind === 'entity'
            ? <circle cx={x} cy={y} r={node.seed ? 5 : 4} fill={node.seed ? '#E8A33D' : '#3E9C86'} />
            : <rect x={x - 5} y={y - 5} width="10" height="10" rx={node.kind === 'segment' ? 2 : 0}
              transform={node.kind === 'episode' ? `rotate(45 ${x} ${y})` : undefined} fill={node.seed ? '#E8A33D' : node.kind === 'segment' ? '#6685B4' : '#9375AD'} />}
          <circle cx={x} cy={y} r="11" fill="transparent" />
          <text x={x} y={y + 10} textAnchor="middle" dominantBaseline="hanging" fontSize={LABEL_FONT} fontWeight={node.seed ? 600 : 400} fill={node.seed ? '#9A5B0A' : '#1F2328'}>
            {node.lines.map((line, i) => <tspan key={i} x={x} dy={i ? LABEL_LINE : 0}>{line}</tspan>)}
          </text></g>;
      })}
    </svg>
  </GraphViewport>;
}

function BackgroundNote({ note, evidence, memoryId, highlighted, onHover, onImage }: { note: CommunityNote; evidence: RetrievalEvidence; memoryId: string | null } & NoteEvents) {
  const bg = evidence.background!;
  return <article id={`ev-${note.id}`} data-community-note={note.id} onMouseEnter={() => onHover(note.id)} onMouseLeave={() => onHover(null)} className={`rounded-xl ${highlighted ? 'ring-2 ring-[#E8A33D]/50' : ''}`}>
    <CommunityGraph key={note.entities.map((e) => e.id).join('|')} note={note} edges={bg.edges ?? []} crops={bg.crops ?? {}} memoryId={memoryId} onImage={onImage} />
    {bg.edges?.some((edge) => edge.kind === "association") && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 px-1 text-[10px] text-[#66717B]" aria-label="Community graph legend">
      <span>● Entity</span><span>◇ Episode</span><span>□ Segment</span>
      <span>Group → entity: associate with</span>
    </div>}
  </article>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-ink-line bg-[#EFF0F1] p-4 text-[12px] leading-relaxed text-mist">{children}</p>;
}

export function EvidencePanel({ evidence, memoryId, activeKind, onSelectKind, hoveredEvidence, onHoverEvidence, answering = false }: {
  evidence: RetrievalEvidence | null; memoryId: string | null;
  activeKind: EvidenceKind; onSelectKind: (kind: EvidenceKind) => void;
  hoveredEvidence: string | null; onHoverEvidence: (id: string | null) => void;
  answering?: boolean;
}) {
  const [preview, setPreview] = useState<PreviewImage | null>(null);
  const notes = buildNotes(evidence);
  const tabs = <div className="flex gap-1 rounded-lg bg-[#EAEBEC] p-1">{(['factual', 'background'] as EvidenceKind[]).map((kind) => <button type="button" key={kind} aria-pressed={activeKind === kind} onClick={() => onSelectKind(kind)} className={`flex-1 rounded-md px-3 py-2 text-[12px] ${activeKind === kind ? 'bg-[#DADBDE] text-[#1F2023]' : 'text-[#60656C] hover:text-[#0D0D0D]'}`}>{kind === 'factual' ? 'Factual' : 'Background'}<span className="ml-2 text-[10px] opacity-60">{kind === 'factual' ? notes.factual.length : notes.background.length}</span></button>)}</div>;
  let body: React.ReactNode;
  if (!evidence) body = <Empty>{answering ? "The evidence appears with the answer." : "Ask a question to see its evidence."}</Empty>;
  else if (activeKind === 'factual') {
    body = !notes.factual.length ? <Empty>No factual evidence for this question.</Empty>
      : notes.factual.map((note) => <ConversationNote key={note.id} note={note} evidence={evidence} memoryId={memoryId} highlighted={hoveredEvidence === note.id} onHover={onHoverEvidence} onImage={setPreview} />);
  } else {
    body = !notes.background.length ? <Empty>No background community for this question.</Empty>
      : notes.background.map((note) => <BackgroundNote key={note.id} note={note} evidence={evidence} memoryId={memoryId} highlighted={hoveredEvidence === note.id} onHover={onHoverEvidence} onImage={setPreview} />);
  }
  return <div>
    {tabs}
    <div className="mt-3 space-y-4">{body}</div>
    {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
  </div>;
}
