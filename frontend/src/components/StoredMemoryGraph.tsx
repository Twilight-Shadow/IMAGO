"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { ArchitectureView } from "@/lib/architecture";
import type { FactRecord, MemorySnapshot, RecordSelection } from "@/lib/memory-api";
import { memoryScene, type Point, type MemoryScene, type SceneNode, type SceneEdge } from "@/lib/memory-scene";

type Bounds = { x: number; y: number; width: number; height: number };
type Transform = { x: number; y: number; scale: number };
type Curve = { edge: SceneEdge; points: Point[]; bounds: Bounds };
type Hit = { selection: RecordSelection; label: string; fact?: FactRecord };
type Prepared = { scene: MemoryScene; curves: Curve[]; paths: Map<string, { path: Path2D; bounds: Bounds }> };
const cameras = new Map<string, { centerX: number; centerY: number; scale: number }>();
const same = (a: RecordSelection | null, b: RecordSelection) => a?.kind === b.kind && a.id === b.id && a.cropId === b.cropId;
const bounds = (points: Point[]): Bounds => {
  const x = Math.min(...points.map((p) => p.x)), y = Math.min(...points.map((p) => p.y));
  return { x, y, width: Math.max(...points.map((p) => p.x)) - x, height: Math.max(...points.map((p) => p.y)) - y };
};
const overlaps = (a: Bounds, b: Bounds, padding = 0) => a.x + a.width + padding >= b.x && a.x - padding <= b.x + b.width && a.y + a.height + padding >= b.y && a.y - padding <= b.y + b.height;

function prepare(scene: MemoryScene, snapshot: MemorySnapshot): Prepared {
  const hg = new Map(scene.nodes.filter((n) => n.key.startsWith("hg-")).map((n) => [n.selection.id, n]));
  const hulls = new Map(scene.hulls.map((h) => [h.id, h]));
  const paths = new Map<string, { path: Path2D; bounds: Bounds }>();
  for (const episode of snapshot.graph.episode) {
    const hull = hulls.get(episode.id);
    const points = episode.bindings.map((b) => hg.get(b.entity_id)).filter((p): p is SceneNode => !!p);
    if (hull && points.length) paths.set(hull.id, { path: new Path2D(hull.path), bounds: bounds(points) });
  }
  const curves = scene.edges.map((edge): Curve => {
    const a = edge.a, b = edge.b, length = Math.hypot(b.x - a.x, b.y - a.y);
    let points: Point[];
    if (length < 1) {
      points = Array.from({ length: 25 }, (_, i) => { const angle = Math.PI * .25 + i / 24 * Math.PI * 1.5; return { x: a.x + 28 + 28 * Math.cos(angle), y: a.y - 28 + 28 * Math.sin(angle) }; });
    } else {
      const bend = edge.bend ?? 0;
      const control = { x: (a.x + b.x) / 2 - (b.y - a.y) / length * bend, y: (a.y + b.y) / 2 + (b.x - a.x) / length * bend };
      const count = bend ? 16 : 1;
      points = Array.from({ length: count + 1 }, (_, i) => { const t = i / count; return { x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * control.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * control.y + t * t * b.y }; });
      if (edge.arrow) {
        const end = points[points.length - 1], previous = points[points.length - 2], d = Math.hypot(end.x - previous.x, end.y - previous.y);
        if (d > 14) points[points.length - 1] = { x: end.x - (end.x - previous.x) / d * 12, y: end.y - (end.y - previous.y) / d * 12 };
      }
    }
    return { edge, points, bounds: bounds(points) };
  });
  return { scene, curves, paths };
}

function distance(point: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

export function StoredMemoryGraph({ snapshot, view, selection, onSelect, expanded = false }: {
  snapshot: MemorySnapshot; view: ArchitectureView; selection: RecordSelection | null;
  onSelect: (selection: RecordSelection) => void; expanded?: boolean;
}) {
  const scene = useMemo(() => memoryScene(snapshot.graph, view), [snapshot.graph, view]);
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const tooltip = useRef<HTMLDivElement>(null), percent = useRef<HTMLSpanElement>(null);
  const transform = useRef<Transform>({ x: 20, y: 20, scale: 1 });
  const screen = useRef({ width: 0, height: 0, dpr: 1 });
  const prepared = useRef<Prepared | null>(null), frame = useRef(0);
  const visible = useRef<{ nodes: SceneNode[]; curves: Curve[]; labels: MemoryScene["hulls"] }>({ nodes: [], curves: [], labels: [] });
  const props = useRef({ selection, onSelect, snapshot, view });
  props.current = { selection, onSelect, snapshot, view };
  const drag = useRef<{ x: number; y: number; start: Transform; moved: boolean } | null>(null);
  const pendingCamera = useRef<ReturnType<typeof cameras.get>>(undefined);

  const draw = useCallback(() => {
    frame.current = 0;
    const ctx = canvas.current?.getContext("2d"), data = prepared.current;
    if (!ctx || !data) return;
    const { width, height, dpr } = screen.current, t = transform.current;
    if (!width || !height) return;
    const selected = props.current.selection;
    const viewport = { x: -t.x / t.scale, y: -t.y / t.scale, width: width / t.scale, height: height / t.scale };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height);
    ctx.translate(t.x, t.y); ctx.scale(t.scale, t.scale);
    const related = new Set<string>();
    if (selected?.kind === "entity") related.add(selected.id);
    if (selected?.kind === "episode") props.current.snapshot.graph.episode.find((e) => e.id === selected.id)?.bindings.forEach((b) => related.add(b.entity_id));
    if (selected?.kind === "fact") { const fact = props.current.snapshot.graph.fact.find((f) => f.id === selected.id); if (fact) { related.add(fact.subject_id); related.add(fact.object_id); } }
    const dense = data.scene.hulls.length > 30, labels: MemoryScene["hulls"] = [], labelCells = new Set<string>();
    for (const hull of data.scene.hulls) {
      const compiled = data.paths.get(hull.id), active = selected?.kind === "episode" && selected.id === hull.id;
      if (compiled && overlaps(compiled.bounds, viewport, 40)) {
        ctx.strokeStyle = hull.color; ctx.lineWidth = (active ? 2.2 : 1) / t.scale;
        if (active || !dense) { ctx.globalAlpha = active ? .1 : .025; ctx.fillStyle = hull.color; ctx.fill(compiled.path); }
        ctx.globalAlpha = active ? .95 : selected ? .035 : dense ? .12 : .6; ctx.stroke(compiled.path);
      }
      if (overlaps({ x: hull.x - 10, y: hull.y - 12, width: 180, height: 22 }, viewport) && (t.scale > .65 || active)) {
        const cell = `${Math.floor((hull.x * t.scale + t.x) / 150)}:${Math.floor((hull.y * t.scale + t.y) / 24)}`;
        if (labelCells.has(cell) && !active) continue;
        labelCells.add(cell); labels.push(hull);
      }
    }
    const curves = data.curves.filter((c) => overlaps(c.bounds, viewport, 15));
    for (const { edge, points } of curves) {
      const active = selected?.kind === "fact" && edge.fact?.id === selected.id;
      ctx.globalAlpha = active ? 1 : selected && edge.fact ? .14 : edge.dashed ? .07 : .38;
      ctx.strokeStyle = active ? "#F5C47B" : edge.color; ctx.lineWidth = (active ? 2.5 : 1) / t.scale;
      ctx.setLineDash(edge.dashed && t.scale > .35 ? [4 / t.scale, 6 / t.scale] : []);
      ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y); ctx.stroke();
      if (edge.arrow && (t.scale > .35 || active)) {
        const end = points[points.length - 1], prev = points[points.length - 2], angle = Math.atan2(end.y - prev.y, end.x - prev.x), size = 5 / t.scale;
        ctx.beginPath(); ctx.moveTo(end.x - size * Math.cos(angle - .5), end.y - size * Math.sin(angle - .5)); ctx.lineTo(end.x, end.y); ctx.lineTo(end.x - size * Math.cos(angle + .5), end.y - size * Math.sin(angle + .5)); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    const nodes = data.scene.nodes.filter((n) => overlaps({ x: n.x, y: n.y, width: 0, height: 0 }, viewport, 75 / t.scale)), occupied = new Set<string>();
    for (const node of nodes) {
      const active = same(selected, node.selection), highlight = active || related.has(node.selection.id);
      ctx.globalAlpha = selected && !highlight ? .5 : 1;
      ctx.fillStyle = "#152032"; ctx.strokeStyle = highlight ? "#F5C47B" : node.color; ctx.lineWidth = (highlight ? 2 : 1.3) / t.scale;
      const radius = Math.max(active ? 9 : 7, 1.4 / t.scale);
      if (highlight) { ctx.globalAlpha = .16; ctx.fillStyle = node.color; ctx.beginPath(); ctx.arc(node.x, node.y, radius + 5 / t.scale, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; ctx.fillStyle = "#152032"; }
      ctx.beginPath(); ctx.arc(node.x, node.y, radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const cell = `${Math.floor((node.x * t.scale + t.x) / 120)}:${Math.floor((node.y * t.scale + t.y) / 24)}`;
      if (highlight || (t.scale >= .65 && nodes.length < 220 && !occupied.has(cell))) {
        occupied.add(cell); ctx.globalAlpha = highlight ? 1 : .9; ctx.fillStyle = highlight ? "#F0F5FF" : "#A7B9D1"; ctx.font = `${11 / t.scale}px system-ui`; ctx.textAlign = "center";
        ctx.fillText(node.label.length > 24 ? node.label.slice(0, 23) + "…" : node.label, node.x, node.y + radius + 16 / t.scale);
      }
    }
    for (const hull of labels) {
      ctx.globalAlpha = 1; ctx.fillStyle = "#152032"; ctx.fillRect(hull.x - 10, hull.y - 12, 180, 22);
      ctx.strokeStyle = hull.color; ctx.lineWidth = 1 / t.scale; ctx.strokeRect(hull.x - 10, hull.y - 12, 180, 22);
      ctx.fillStyle = hull.color; ctx.font = "10px system-ui"; ctx.textAlign = "left"; ctx.fillText(hull.label.slice(0, 26) + (hull.label.length > 26 ? "…" : ""), hull.x, hull.y + 2);
    }
    visible.current = { nodes, curves, labels };
    if (percent.current) percent.current.textContent = Math.round(t.scale * 100) + "%";
    if (host.current) { host.current.dataset.scale = String(t.scale); host.current.dataset.graphTransform = `${t.x},${t.y},${t.scale}`; }
  }, []);
  const schedule = useCallback(() => { if (!frame.current) frame.current = requestAnimationFrame(draw); }, [draw]);
  useEffect(() => { prepared.current = prepare(scene, props.current.snapshot); schedule(); }, [scene, schedule]);
  useEffect(() => { schedule(); }, [selection, schedule]);
  useEffect(() => {
    const key = snapshot.memory.id + ":" + view, previous = cameras.get(key), box = screen.current;
    pendingCamera.current = previous;
    transform.current = previous && box.width ? { scale: previous.scale, x: box.width / 2 - previous.centerX * previous.scale, y: box.height / 2 - previous.centerY * previous.scale } : { x: 20, y: 20, scale: 1 };
    if (box.width) pendingCamera.current = undefined;
    schedule();
    return () => { const t = transform.current, s = screen.current; if (s.width) cameras.set(key, { centerX: (s.width / 2 - t.x) / t.scale, centerY: (s.height / 2 - t.y) / t.scale, scale: t.scale }); };
  }, [snapshot.memory.id, view, schedule]);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const resize = () => {
      const box = element.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2), old = screen.current, t = transform.current;
      const camera = pendingCamera.current;
      if (camera) { transform.current = { scale: camera.scale, x: box.width / 2 - camera.centerX * camera.scale, y: box.height / 2 - camera.centerY * camera.scale }; pendingCamera.current = undefined; }
      else if (old.width) transform.current = { ...t, x: t.x + (box.width - old.width) / 2, y: t.y + (box.height - old.height) / 2 };
      screen.current = { width: box.width, height: box.height, dpr };
      if (canvas.current) { canvas.current.width = Math.round(box.width * dpr); canvas.current.height = Math.round(box.height * dpr); } schedule();
    };
    const observer = new ResizeObserver(resize); observer.observe(element); resize();
    return () => { observer.disconnect(); cancelAnimationFrame(frame.current); frame.current = 0; };
  }, [schedule]);
  const zoom = useCallback((factor: number, x: number, y: number) => {
    const t = transform.current, scale = Math.max(.025, Math.min(4, t.scale * factor)), ratio = scale / t.scale;
    transform.current = { scale, x: x - (x - t.x) * ratio, y: y - (y - t.y) * ratio };
    if (tooltip.current) tooltip.current.hidden = true;
    schedule();
  }, [schedule]);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => { event.preventDefault(); const box = element.getBoundingClientRect(); zoom(Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * .0018), event.clientX - box.left, event.clientY - box.top); };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoom]);

  function hit(x: number, y: number): Hit | null {
    const t = transform.current, point = { x: (x - t.x) / t.scale, y: (y - t.y) / t.scale };
    for (const node of visible.current.nodes) if (Math.hypot(node.x - point.x, node.y - point.y) <= Math.max(12 / t.scale, 10)) return { selection: node.selection, label: node.label };
    for (const label of visible.current.labels) if (point.x >= label.x - 10 && point.x <= label.x + 170 && point.y >= label.y - 12 && point.y <= label.y + 10) return { selection: { kind: "episode", id: label.id }, label: label.label };
    let best: Curve | null = null, closest = 7 / t.scale;
    for (const curve of visible.current.curves) {
      if (!curve.edge.fact || !overlaps(curve.bounds, { ...point, width: 0, height: 0 }, closest)) continue;
      for (let i = 1; i < curve.points.length; i++) { const d = distance(point, curve.points[i - 1], curve.points[i]); if (d < closest) { closest = d; best = curve; } }
    }
    return best?.edge.fact ? { selection: { kind: "fact", id: best.edge.fact.id }, label: best.edge.fact.predicate, fact: best.edge.fact } : null;
  }
  function pointer(event: React.PointerEvent<HTMLDivElement>) { const box = event.currentTarget.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; }
  function fit(box: Bounds) {
    const { width, height } = screen.current, scale = Math.max(.025, Math.min(1, (width - 100) / Math.max(120, box.width), (height - 120) / Math.max(120, box.height)));
    transform.current = { scale, x: width / 2 - (box.x + box.width / 2) * scale, y: height / 2 - (box.y + box.height / 2) * scale }; schedule();
  }
  function locate() {
    if (!selection) return;
    let points: Point[] = [];
    if (selection.kind === "fact") points = prepared.current?.curves.find((c) => c.edge.fact?.id === selection.id)?.points ?? [];
    else if (selection.kind === "episode") { const ids = new Set(snapshot.graph.episode.find((e) => e.id === selection.id)?.bindings.map((b) => b.entity_id)); points = scene.nodes.filter((n) => n.key.startsWith("hg-") && ids.has(n.selection.id)); }
    else points = scene.nodes.filter((n) => same(selection, n.selection) && !(view === "overview" && n.key.startsWith("tkg-")));
    if (points.length) fit(bounds(points));
  }

  return <div className={`relative overflow-hidden rounded-lg border border-[#28384F] bg-[#111927] ${expanded ? "h-full min-h-0" : "h-[340px]"}`}>
    <div ref={host} aria-label="Memory graph canvas" tabIndex={0} className="absolute inset-0 touch-none select-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#8EB5EF]"
      style={{ cursor: "grab", backgroundImage: "radial-gradient(#3c4e682e 1px, transparent 1px)", backgroundSize: "20px 20px" }}
      onPointerDown={(event) => { if (event.button !== 0) return; const p = pointer(event); event.currentTarget.setPointerCapture(event.pointerId); drag.current = { ...p, start: { ...transform.current }, moved: false }; }}
      onPointerMove={(event) => {
        const p = pointer(event), start = drag.current;
        if (start) {
          if (Math.hypot(p.x - start.x, p.y - start.y) > 4) start.moved = true;
          if (start.moved) { transform.current = { ...start.start, x: start.start.x + p.x - start.x, y: start.start.y + p.y - start.y }; event.currentTarget.style.cursor = "grabbing"; if (tooltip.current) tooltip.current.hidden = true; schedule(); }
          return;
        }
        const target = hit(p.x, p.y); event.currentTarget.style.cursor = target ? "pointer" : "grab";
        if (tooltip.current) {
          tooltip.current.hidden = !target;
          if (target) {
            const f = target.fact, dates = f?.evidence.map((e) => e.observed_date).filter(Boolean) ?? [];
            tooltip.current.textContent = f ? `${f.predicate}\nt_obs: ${Array.from(new Set(dates)).join(", ") || "unset"}\nt_start: ${f.valid_time?.date ?? f.valid_time?.start ?? "unset"}\nt_end: ${f.valid_time?.date ?? f.valid_time?.end ?? "unset"}\nClick to edit edge` : target.label;
            tooltip.current.style.left = Math.max(8, Math.min(p.x + 12, screen.current.width - 255)) + "px"; tooltip.current.style.top = Math.max(8, Math.min(p.y + 12, screen.current.height - 125)) + "px";
          }
        }
      }}
      onPointerUp={(event) => { const start = drag.current; drag.current = null; event.currentTarget.style.cursor = "grab"; if (start && !start.moved) { const p = pointer(event), target = hit(p.x, p.y); if (target) props.current.onSelect(target.selection); } if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
      onPointerCancel={() => { drag.current = null; if (host.current) host.current.style.cursor = "grab"; }}
      onPointerLeave={() => { if (tooltip.current) tooltip.current.hidden = true; }}
      onDoubleClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); zoom(1.4, event.clientX - box.left, event.clientY - box.top); }}
      onKeyDown={(event) => {
        if (["+", "=", "-"].includes(event.key)) { event.preventDefault(); zoom(event.key === "-" ? 1 / 1.25 : 1.25, screen.current.width / 2, screen.current.height / 2); }
        else if (event.key.startsWith("Arrow")) { event.preventDefault(); transform.current = { ...transform.current, x: transform.current.x + (event.key === "ArrowLeft" ? 50 : event.key === "ArrowRight" ? -50 : 0), y: transform.current.y + (event.key === "ArrowUp" ? 50 : event.key === "ArrowDown" ? -50 : 0) }; schedule(); }
      }}>
      <canvas ref={canvas} aria-label="Stored memory graph. Drag to pan, scroll to zoom. Open Expand to search records." className="absolute inset-0 h-full w-full" />
    </div>
    {!scene.nodes.length && <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8 text-center text-[12px] text-[#8EA3C1]">{view === "image" ? "This memory has no images yet." : "No committed graph yet. Import a memory or replay a history."}</div>}
    <div ref={tooltip} hidden className="pointer-events-none absolute z-10 max-w-[245px] whitespace-pre-line rounded-lg border border-[#496487] bg-[#0C1524]/95 px-3 py-2 text-[11px] leading-relaxed text-[#CDDCF0] shadow-xl" />
    <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-lg border border-[#3B4D68] bg-[#0C1422]/95 p-1 shadow-lg">
      <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.25, screen.current.width / 2, screen.current.height / 2)} className="h-7 w-7 rounded text-[#CFDCF0] hover:bg-[#2C3D58]">−</button>
      <span ref={percent} className="w-10 text-center font-mono text-[10px] text-[#96ACCA]">100%</span>
      <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25, screen.current.width / 2, screen.current.height / 2)} className="h-7 w-7 rounded text-[#CFDCF0] hover:bg-[#2C3D58]">+</button>
      <button type="button" onClick={() => { transform.current = { x: 20, y: 20, scale: 1 }; schedule(); }} className="border-l border-[#3B4D68] px-2 text-[10px] text-[#9CB5D8]">Reset</button>
      <button type="button" onClick={() => fit({ x: 0, y: 0, width: scene.width, height: scene.height })} className="px-2 text-[10px] text-[#9CB5D8]">Fit</button>
      {selection && <button type="button" onClick={locate} className="border-l border-[#3B4D68] px-2 text-[10px] text-[#B9D4F5]">Locate</button>}
    </div>
    <div className="pointer-events-none absolute right-3 top-3 rounded bg-[#0C1422]/80 px-2 py-1 text-right text-[9px] text-[#8FA6C5]">Drag to pan · scroll to zoom</div>
  </div>;
}
