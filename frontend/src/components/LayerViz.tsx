"use client";

import { useId } from "react";
import type { KeyboardEvent } from "react";
import type { LayerId } from "@/lib/mock";
import {
  ENTITIES, EPISODES, FACTS, IMAGES, SOURCES, LAYER_COLORS,
  relatedMemory, selectionKey,
  type ArchitectureView, type MemorySelection,
} from "@/lib/architecture";

type Point = { x: number; y: number };

// Build a rounded convex enclosure around the actual hyperedge members.
// Sampling a padded circle at each vertex keeps every member inside the hull,
// including shared vertices, without self-intersecting curves.
export function hyperedgeHull(points: Point[], padding = 27) {
  if (!points.length) return "";
  const cloud = points.flatMap((p) => Array.from({ length: 16 }, (_, i) => ({
    x: p.x + padding * Math.cos(i * Math.PI / 8),
    y: p.y + padding * Math.sin(i * Math.PI / 8),
  }))).sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const half = (input: Point[]) => {
    const hull: Point[] = [];
    for (const p of input) {
      while (hull.length > 1 && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop();
      hull.push(p);
    }
    return hull.slice(0, -1);
  };
  const hull = [...half(cloud), ...half([...cloud].reverse())];
  const mid = (a: Point, b: Point) => `${(a.x + b.x) / 2},${(a.y + b.y) / 2}`;
  return `M ${mid(hull[hull.length - 1], hull[0])} ` + hull.map((p, i) => `Q ${p.x},${p.y} ${mid(p, hull[(i + 1) % hull.length])}`).join(" ") + " Z";
}

function arrowLine(a: Point, b: Point, padding = 9) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const dx = (b.x - a.x) / length;
  const dy = (b.y - a.y) / length;
  return { x1: a.x + dx * padding, y1: a.y + dy * padding, x2: b.x - dx * (padding + 3), y2: b.y - dy * (padding + 3) };
}

export function ArchitectureDiagram({
  view, selection, hover, onSelect, onHover, fit = false,
}: {
  view: ArchitectureView;
  selection: MemorySelection | null;
  hover: MemorySelection | null;
  onSelect: (selection: MemorySelection) => void;
  onHover: (selection: MemorySelection | null) => void;
  flashLayer: LayerId | null;
  fit?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const focus = hover ?? selection;
  const related = relatedMemory(focus);
  const overview = view === "overview";
  const show = (layer: LayerId) => overview || view === layer;
  const isRelated = (kind: MemorySelection["kind"], key: string) => {
    if (!focus) return true;
    return (kind === "entity" ? related.entities : kind === "episode" ? related.episodes : kind === "image" ? related.images : related.sources).has(key);
  };
  const opacity = (kind: MemorySelection["kind"], key: string) => isRelated(kind, key) ? 1 : 0.24;
  const events = (target: MemorySelection) => ({
    role: "button" as const,
    tabIndex: 0,
    "aria-pressed": selectionKey(selection) === selectionKey(target),
    onClick: () => onSelect(target),
    onPointerEnter: () => onHover(target),
    onPointerLeave: () => onHover(null),
    onFocus: () => onHover(target),
    onBlur: () => onHover(null),
    onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onSelect(target);
      }
    },
    className: "cursor-pointer outline-none focus-visible:[filter:drop-shadow(0_0_5px_#E8A33D)]",
  });
  const viewBox = overview ? "0 0 610 584" : view === "episodic" ? "0 32 515 178" : view === "tkg" ? "0 236 515 146" : "42 428 466 156";

  return (
    <svg viewBox={viewBox} className={`block w-full ${fit ? "h-full" : ""}`} role="group" aria-label={overview ? "Connected memory architecture" : `${view} memory structure`}>
      <defs>
        <marker id={`${id}-arrow`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M1 1 L7 4 L1 7" fill="none" stroke="context-stroke" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </marker>
        <pattern id={`${id}-grid`} width="20" height="20" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.65" fill="#65728A" opacity="0.17" />
        </pattern>
      </defs>

      <rect x="0" y="0" width="610" height="584" rx="12" fill={`url(#${id}-grid)`} pointerEvents="none" />

      {overview && <>
        <rect x="525" y="44" width="72" height="512" rx="12" fill="#192235" fillOpacity="0.65" />
        <text x="561" y="29" textAnchor="middle" fill="#8293AE" fontSize="12">Sources</text>
        <path d="M 517 54 V 559" stroke="#354158" strokeDasharray="2 7" />

        {/* Entity occurrence alignment across the episodic and factual layers. */}
        {ENTITIES.map((entity) => <line key={entity.id}
          x1={entity.x} y1={entity.ey + 8} x2={entity.x} y2={entity.ky - 9}
          stroke={focus && related.entities.has(entity.id) ? "#B3C8E7" : "#56647C"}
          strokeWidth={focus && related.entities.has(entity.id) ? 1.8 : 1.25}
          strokeDasharray="4 5" opacity={opacity("entity", entity.id)} pointerEvents="none" />)}

        {/* Facts resolve to the image roots that ground them visually. */}
        {IMAGES.flatMap((image) => image.entities.map((entityId) => {
          const entity = ENTITIES.find((e) => e.id === entityId)!;
          return <line key={`${image.id}-${entityId}`} x1={entity.x} y1={entity.ky + 9}
            x2={image.x} y2="449" stroke={focus && related.images.has(image.id) ? LAYER_COLORS.image : "#687083"}
            strokeWidth="1.4" strokeDasharray="5 5" opacity={opacity("image", image.id)} pointerEvents="none" />;
        }))}

        <g stroke="#849FC8" strokeWidth="1.7" strokeDasharray="2 4" fill="none" pointerEvents="none" markerStart={`url(#${id}-arrow)`} markerEnd={`url(#${id}-arrow)`}>
          {focus && related.episodes.has("ep1") && <path d="M 185 159 C 264 195 495 192 543 123" />}
          {focus && related.episodes.has("ep2") && <path d="M 309 143 C 423 192 510 224 543 281" />}
          <path d="M 489 133 C 516 166 513 420 544 468" opacity={opacity("episode", "ep3")} />
          <path d="M 475 299 C 512 313 515 452 544 485" opacity={opacity("source", "s3")} />
          <path d="M 495 500 L 542 500" opacity={opacity("source", "s3")} />
        </g>

        <g fontSize="11" fill="#8B9CB5">
          <rect x="195" y="185" width="109" height="18" rx="9" fill="#111927" />
          <text x="249.5" y="198" textAnchor="middle">entity alignment</text>
          <rect x="202" y="381" width="99" height="18" rx="9" fill="#111927" />
          <text x="251.5" y="394" textAnchor="middle">visual reference</text>
        </g>
      </>}

      {show("episodic") && <g>
        {EPISODES.map((episode) => <g key={episode.id} {...events({ kind: "episode", id: episode.id })}
          aria-label={`Episode: ${episode.label}`} opacity={opacity("episode", episode.id)}>
          <title>{`${episode.label}: ${episode.members.length} shared entities`}</title>
          <path d={hyperedgeHull(episode.members.map((entityId) => {
            const e = ENTITIES.find((item) => item.id === entityId)!;
            return { x: e.x, y: e.ey };
          }))} fill={episode.color} fillOpacity={focus && related.episodes.has(episode.id) ? 0.18 : 0.08}
            stroke={episode.color} strokeOpacity="0.85" strokeWidth={focus && related.episodes.has(episode.id) ? 2.4 : 1.6} />
          <text x={episode.labelX} y={episode.labelY} fill={episode.color} fontSize="12" fontWeight="500">{episode.short}</text>
        </g>)}
        {ENTITIES.map((entity) => <g key={entity.id} {...events({ kind: "entity", id: entity.id })}
          aria-label={`Episode entity: ${entity.label}`} opacity={opacity("entity", entity.id)}>
          <title>{entity.label}</title>
          <circle cx={entity.x} cy={entity.ey} r="15" fill="transparent" />
          {focus && related.entities.has(entity.id) && <circle cx={entity.x} cy={entity.ey} r="12" fill="#D3DEEF" fillOpacity="0.09" />}
          <circle cx={entity.x} cy={entity.ey} r="7.5" fill="#111927" stroke="#D3DEEF" strokeWidth="1.6" />
          <text x={entity.x} y={entity.ey + 22} textAnchor="middle" fill="#98A9C2" fontSize="10.5">{entity.id}</text>
        </g>)}
      </g>}

      {show("tkg") && <g>
        {FACTS.map((fact) => {
          const a = ENTITIES.find((e) => e.id === fact.from)!;
          const b = ENTITIES.find((e) => e.id === fact.to)!;
          const active = !focus || (related.entities.has(a.id) && related.entities.has(b.id));
          return <g key={`${fact.from}-${fact.to}`} opacity={active ? 1 : 0.2}>
            <title>{`${a.label} → ${fact.label} → ${b.label}${fact.interval ? ` · ${fact.interval}` : ""}`}</title>
            <line {...arrowLine({ x: a.x, y: a.ky }, { x: b.x, y: b.ky })}
              stroke={focus && active ? "#93DFC9" : "#A3B2C9"} strokeWidth={focus && active ? 1.9 : 1.4} markerEnd={`url(#${id}-arrow)`} />
            {fact.interval && <g>
              <rect x="120" y="244" width="88" height="16" rx="4" fill="#111927" />
              <text x="164" y="255" textAnchor="middle" fontSize="11" fill="#9ADAC6" fontStyle="italic">[t_start, t_end]</text>
            </g>}
          </g>;
        })}
        {ENTITIES.map((entity) => <g key={entity.id} {...events({ kind: "entity", id: entity.id })}
          aria-label={`Entity: ${entity.label}`} opacity={opacity("entity", entity.id)}>
          <title>{entity.label}</title>
          <circle cx={entity.x} cy={entity.ky} r="16" fill="transparent" />
          {focus && related.entities.has(entity.id) && <circle cx={entity.x} cy={entity.ky} r="14" fill="#77CDB7" fillOpacity="0.12" />}
          <circle cx={entity.x} cy={entity.ky} r="8.5" fill="#111F25" stroke="#A4DFCD" strokeWidth="1.7" />
          <text x={entity.x} y={entity.ky + 23} textAnchor="middle" fill="#A8BECA" fontSize="10.5">{entity.id}</text>
        </g>)}
      </g>}

      {show("image") && <g>
        {IMAGES.map((img) => {
          const children = [img.x - 38, img.x, img.x + 38];
          const parentX = children[img.branch];
          const leaves = [parentX - 18, parentX + 18];
          const nodes = [{ x: img.x, y: 457 }, ...children.map((x) => ({ x, y: 500 })), ...leaves.map((x) => ({ x, y: 543 }))];
          const edges: [Point, Point][] = [
            ...children.map((x): [Point, Point] => [{ x: img.x, y: 457 }, { x, y: 500 }]),
            ...leaves.map((x): [Point, Point] => [{ x: parentX, y: 500 }, { x, y: 543 }]),
          ];
          return <g key={img.id} {...events({ kind: "image", id: img.id })}
            aria-label={`Image tree: ${img.label}`} opacity={opacity("image", img.id)}>
            <title>{`${img.label}: image → regions → objects`}</title>
            <rect x={img.x - 65} y="436" width="122" height="122" rx="10" fill="#E5B563"
              fillOpacity={focus && related.images.has(img.id) ? 0.1 : 0.025}
              stroke={focus && related.images.has(img.id) ? "#E5B56355" : "transparent"} />
            {edges.map(([a, b], index) => <line key={index} {...arrowLine(a, b, 7)} stroke="#9EABC0" strokeWidth="1.4" markerEnd={`url(#${id}-arrow)`} />)}
            {nodes.map((node, index) => <circle key={index} cx={node.x} cy={node.y} r={index === 0 ? 8.5 : 7.5} fill="#24231F" stroke="#E5B563" strokeWidth="1.5" />)}
            <text x={img.x} y="575" textAnchor="middle" fill="#C9AD79" fontSize="11">{img.short}</text>
          </g>;
        })}
      </g>}

      {overview && <g>
        {SOURCES.map((source) => <g key={source.id} {...events({ kind: "source", id: source.id })}
          aria-label={`Source: ${source.label}`} opacity={opacity("source", source.id)}>
          <title>{`${source.label} · ${source.time}`}</title>
          <rect x="535" y={source.y - 32} width="52" height="75" rx="8" fill="transparent" />
          <path d={`M 546 ${source.y - 25} L 558 ${source.y - 37} H 578 V ${source.y + 15} H 546 Z M 546 ${source.y - 25} H 558 V ${source.y - 37}`}
            fill="#172338" stroke="#8CA9D7" strokeWidth="1.5" strokeLinejoin="round" />
          {[0, 1, 2, 3, 4].map((line) => <line key={line} x1="552" x2="572" y1={source.y - 17 + line * 5} y2={source.y - 17 + line * 5} stroke="#8CA9D7" strokeWidth="1" opacity="0.75" />)}
          <text x="562" y={source.y + 34} textAnchor="middle" fill="#A3B6D3" fontSize="11">{source.short}</text>
        </g>)}
        {[207, 404].map((y) => <text key={y} x="562" y={y} textAnchor="middle" fill="#667B9A" fontSize="22" letterSpacing="3">···</text>)}
      </g>}
    </svg>
  );
}
