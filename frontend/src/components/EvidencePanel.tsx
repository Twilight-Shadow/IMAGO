"use client";

import { useId, useState } from 'react';
import type { EvidenceKind } from '@/lib/mock';
import { DEMO_COMMUNITIES, DEMO_FACTUAL } from '@/lib/evidence-demo';
import { noteDate, type CommunityNote, type FactualNote } from '@/lib/evidence-notes';
import { ImageLightbox, type PreviewImage } from './ImageLightbox';

type NoteEvents = { highlighted: boolean; onHover: (id: string | null) => void; onImage: (image: PreviewImage) => void };

function ConversationNote({ note, highlighted, onHover, onImage }: { note: FactualNote } & NoteEvents) {
  const first = note.turns[0], last = note.turns[note.turns.length - 1];
  return <article id={`ev-${note.id}`} data-evidence-note={note.id} onMouseEnter={() => onHover(note.id)} onMouseLeave={() => onHover(null)} className={`overflow-hidden rounded-xl border bg-[#F5F2EB] text-[#293444] shadow-lg ${highlighted ? 'border-[#E8A33D] ring-2 ring-[#E8A33D]/30' : 'border-[#D5D3CD]'}`}>
    <header className="border-b border-[#DCDAD3] px-4 pb-3 pt-4">
      <div className="mb-2 flex items-center justify-between gap-2 text-[10px]"><span className="rounded bg-[#DCE8ED] px-2 py-0.5 font-mono font-semibold text-[#476477]">{note.id} · Conversation</span><span className="text-[#7A817F]">{note.turns.length} turns</span></div>
      <h3 className="text-[15px] font-semibold leading-snug tracking-tight text-[#263447]">{note.title}</h3>
      <p className="mt-2 text-[10px] text-[#747D83]"><time dateTime={first.timestamp}>{noteDate(first.timestamp)}</time> · {first.timestamp.slice(11, 16)}–{last.timestamp.slice(11, 16)}</p>
      <p className="mt-1 text-[10px] text-[#747D83]">{note.sessionId} · {note.sessionTitle}</p>
    </header>
    <div className="px-4 py-1">{note.turns.map((turn) => {
      const direct = !!(turn.textRanks.length || turn.imageRanks.length);
      return <section key={turn.id} data-provenance-turn={turn.id} className="border-b border-[#DEDDD6] py-3 last:border-0">
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[9px]"><span className={`mr-auto font-mono ${direct ? 'text-[#4C6576]' : 'text-[#919690]'}`}>T{turn.ordinal.toString().padStart(2, '0')} · {turn.timestamp.slice(11, 16)}</span>
          {turn.textRanks.map((rank) => <span key={`t${rank}`} className="rounded bg-[#DEE9EF] px-1.5 py-0.5 text-[#49697E]">Text #{rank}</span>)}
          {turn.images.filter((image) => DEMO_FACTUAL.imageRanks.has(image.id)).map((image) => <span key={image.id} className="rounded bg-[#EEE0CA] px-1.5 py-0.5 text-[#8C6938]">Image {image.id}</span>)}
          {!direct && <span className="text-[#90948C]">Context</span>}
        </div>
        <div className="space-y-2 text-[12px] leading-[1.65]">
          <div className="flex items-start gap-2"><span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#DADCD5] text-[8px] font-semibold text-[#606A68]" title="User">U</span><p className="min-w-0 break-words text-[#344352]">{turn.user}</p></div>
          <div className="flex items-start gap-2"><span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#E7DFCE] text-[8px] font-semibold text-[#8F764E]" title="Mira">M</span><p className="min-w-0 break-words text-[#747D80]">{turn.assistant}</p></div>
        </div>
        {!!turn.images.length && <div className="ml-6 mt-3 space-y-2">{turn.images.map((image) => {
          const showImage = DEMO_FACTUAL.imageRanks.has(image.id) && !!image.src;
          return <figure key={image.id} data-evidence-image={image.id} data-retrieved-image={showImage ? image.id : undefined} data-caption-only={showImage ? undefined : image.id} className="space-y-1.5">
            {showImage && <button type="button" aria-label={`Open image ${image.id}`} onClick={() => onImage({ src: image.src!, caption: `Image ${image.id} · ${image.caption}` })} className="block w-full overflow-hidden rounded-lg border border-[#D9D5CB] bg-[#E9E5DD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#9E7D48]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image.src} alt={image.caption} loading="lazy" className="h-44 w-full object-contain" />
            </button>}
            <figcaption className="text-[10px] leading-relaxed text-[#74766E]"><span className="mr-1 font-medium text-[#91764C]">Image {image.id}</span> · {image.caption}</figcaption>
          </figure>;
        })}</div>}
      </section>;
    })}</div>
  </article>;
}

function CommunityGraph({ note, onImage }: { note: CommunityNote; onImage: (image: PreviewImage) => void }) {
  const markerId = useId().replace(/:/g, '');
  const positions = [{ x: 64, y: 54 }, { x: 286, y: 54 }, { x: 286, y: 190 }, { x: 64, y: 190 }];
  const nodeById = new Map(note.nodes.map((node, i) => [node.id, { ...node, ...positions[i] }]));
  return <svg viewBox="0 0 380 236" role="img" aria-label={`${note.title}: temporal knowledge graph with visual references`} className="w-full rounded-lg bg-[#172436]">
    <defs><marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10" fill="none" stroke="#789AAB" strokeWidth="1.5" /></marker></defs>
    {note.edges.map((edge, i) => {
      const a = nodeById.get(edge.subject)!, b = nodeById.get(edge.object)!;
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy), start = a.crop ? 36 : 11, end = b.crop ? 38 : 14;
      const x = (a.x + b.x) / 2 + (dx === 0 ? 12 : 0), y = (a.y + b.y) / 2 - (dy === 0 ? 12 : 0);
      return <g key={i}><title>{`${edge.relation} · t_obs ${edge.observed} · t_start ${edge.start} · t_end ${edge.end ?? 'open'}`}</title><line x1={a.x + dx / length * start} y1={a.y + dy / length * start} x2={b.x - dx / length * end} y2={b.y - dy / length * end} stroke="#789AAB" strokeWidth="1.25" markerEnd={`url(#${markerId})`} /><text x={x} y={y} textAnchor={dx === 0 ? 'start' : 'middle'} dominantBaseline="middle" fontSize="9" fill="#9BB9C6" stroke="#172436" strokeWidth="5" paintOrder="stroke">{edge.relation}</text></g>;
    })}
    {Array.from(nodeById.values()).map((node) => <g key={node.id}>
      {node.crop ? <g role="button" tabIndex={0} aria-label={`Open visual reference for ${node.label}`} onClick={() => onImage(node.crop!)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onImage(node.crop!); } }} className="cursor-pointer outline-none focus-visible:opacity-70">
        <rect x={node.x - 36} y={node.y - 31} width="72" height="62" rx="8" fill="#22394B" stroke="#D8BA83" />
        <image href={node.crop.src} x={node.x - 31} y={node.y - 26} width="62" height="52" preserveAspectRatio="xMidYMid meet" data-visual-reference={node.id} />
        <title>{`${node.label} · image region`}</title>
      </g> : <><circle cx={node.x} cy={node.y} r="13" fill="#213E47" opacity=".5" /><circle cx={node.x} cy={node.y} r="7" fill="#172436" stroke="#8CC9BB" strokeWidth="1.6" /></>}
      <text x={node.x} y={node.y + (node.crop ? 46 : 24)} textAnchor="middle" fontSize="10" fill={node.crop ? '#E0CBA6' : '#C4D8DE'}>{node.label}</text>
    </g>)}
  </svg>;
}

function BackgroundNote({ note, highlighted, onHover, onImage }: { note: CommunityNote } & NoteEvents) {
  return <article id={`ev-${note.id}`} data-community-note={note.id} onMouseEnter={() => onHover(note.id)} onMouseLeave={() => onHover(null)} className={`overflow-hidden rounded-xl border bg-[#F0F2EC] p-4 text-[#293C43] shadow-lg ${highlighted ? 'border-[#E8A33D] ring-2 ring-[#E8A33D]/30' : 'border-[#CED8D2]'}`}>
    <header><div className="mb-2 flex items-center justify-between text-[10px]"><span className="rounded bg-[#DAE6DD] px-2 py-0.5 font-mono font-semibold text-[#577566]">{note.id} · TKG community</span><span className="text-[#849087]">#{note.id.slice(1)}</span></div><h3 className="text-[15px] font-semibold tracking-tight">{note.title}</h3><p className="mt-2 text-[10px] text-[#768780]">{noteDate(note.start)}{note.end !== note.start ? ` – ${noteDate(note.end)}` : ''}</p></header>
    <p className="mb-3 mt-2 text-[12px] leading-relaxed text-[#78847E]">{note.summary}</p>
    <CommunityGraph note={note} onImage={onImage} />
  </article>;
}

export function EvidencePanel({ activeKind, onSelectKind, hoveredEvidence, onHoverEvidence }: {
  activeKind: EvidenceKind; onSelectKind: (kind: EvidenceKind) => void;
  hoveredEvidence: string | null; onHoverEvidence: (id: string | null) => void;
}) {
  const [preview, setPreview] = useState<PreviewImage | null>(null);
  const tabs = <div className="flex gap-1 rounded-lg bg-[#1C293D] p-1">{(['factual', 'background'] as EvidenceKind[]).map((kind) => <button type="button" key={kind} aria-pressed={activeKind === kind} onClick={() => onSelectKind(kind)} className={`flex-1 rounded-md px-3 py-2 text-[12px] ${activeKind === kind ? 'bg-[#3C4B61] text-[#F3F5FA]' : 'text-[#91A5C0] hover:text-white'}`}>{kind === 'factual' ? 'Factual' : 'Background'}<span className="ml-2 text-[10px] opacity-60">{kind === 'factual' ? DEMO_FACTUAL.notes.length : DEMO_COMMUNITIES.length}</span></button>)}</div>;
  return <div>
    {tabs}
    <div className="mt-3 space-y-4">{activeKind === 'factual' ? DEMO_FACTUAL.notes.map((note) => <ConversationNote key={note.id} note={note} highlighted={hoveredEvidence === note.id} onHover={onHoverEvidence} onImage={setPreview} />) : DEMO_COMMUNITIES.map((note) => <BackgroundNote key={note.id} note={note} highlighted={hoveredEvidence === note.id} onHover={onHoverEvidence} onImage={setPreview} />)}</div>
    {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
  </div>;
}
