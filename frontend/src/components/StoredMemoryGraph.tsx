"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { MMKG_STYLE } from "@/lib/graph-style";
import type { ArchitectureView } from "@/lib/architecture";
import { memoryAsset, type FactRecord, type MemorySnapshot, type RecordSelection } from "@/lib/memory-api";
import { memoryScene, recordKey, type Bounds, type MemoryScene, type Point, type SceneEdge, type SceneNode, type ScenePlane } from "@/lib/memory-scene";

type Transform = { x: number; y: number; scale: number };
type Curve = { edge: SceneEdge; points: Point[]; bounds: Bounds };
type Hit = { selection: RecordSelection; label: string; fact?: FactRecord } | { view: ArchitectureView; label: string } | { label: string };
type LabelHit = { bounds: Bounds; selection: RecordSelection; label: string };
type Prepared = { scene: MemoryScene; curves: Curve[]; paths: Map<string, Path2D> };
const cameras = new Map<string, { centerX: number; centerY: number; scale: number }>();
const bounds = (points: Point[]): Bounds => {
  const x = Math.min(...points.map((p) => p.x)), y = Math.min(...points.map((p) => p.y));
  return { x, y, width: Math.max(...points.map((p) => p.x)) - x, height: Math.max(...points.map((p) => p.y)) - y };
};
const overlaps = (a: Bounds, b: Bounds, padding = 0) => a.x + a.width + padding >= b.x && a.x - padding <= b.x + b.width && a.y + a.height + padding >= b.y && a.y - padding <= b.y + b.height;

function prepare(scene: MemoryScene): Prepared {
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
  return { scene, curves, paths: new Map(scene.hulls.map((hull) => [hull.id, new Path2D(hull.path)])) };
}

/** Records lit by a selection: the record itself, an episode's members, a fact's ends, an entity's episodes and image regions. */
function relatedKeys(graph: MemorySnapshot["graph"], selected: RecordSelection | null) {
  const keys = new Set<string>();
  if (!selected) return keys;
  keys.add(recordKey(selected));
  const entity = (id: string) => keys.add(recordKey({ kind: "entity", id }));
  if (selected.kind === "episode") graph.episode.find((e) => e.id === selected.id)?.bindings.forEach((b) => entity(b.entity_id));
  if (selected.kind === "fact") { const fact = graph.fact.find((f) => f.id === selected.id); if (fact) { entity(fact.subject_id); entity(fact.object_id); } }
  if (selected.kind === "entity") {
    for (const episode of graph.episode) if (episode.bindings.some((b) => b.entity_id === selected.id)) keys.add(recordKey({ kind: "episode", id: episode.id }));
    for (const link of graph.alignment) if (link.entity_id === selected.id) { keys.add(recordKey({ kind: "image", id: link.image_id })); keys.add(recordKey({ kind: "crop", id: link.image_id, cropId: link.crop_id })); }
  }
  if (selected.kind === "image" || selected.kind === "crop") {
    for (const link of graph.alignment) if (link.image_id === selected.id && (selected.kind === "image" || link.crop_id === selected.cropId)) entity(link.entity_id);
  }
  return keys;
}

/** Whether the scene draws the record as something selectable; the overview draws nothing selectable. */
function sceneShows(scene: MemoryScene, selection: RecordSelection) {
  if (scene.planes.length) return false;
  if (selection.kind === "episode") return scene.hulls.some((hull) => hull.id === selection.id);
  if (selection.kind === "fact") return scene.edges.some((edge) => edge.fact?.id === selection.id);
  const key = recordKey(selection);
  return scene.nodes.some((node) => !node.inert && recordKey(node.selection) === key);
}

/** The structure a selection should focus: hyperedge, triple, or the selected MGIDT point's parent edge. */
function focusTarget(scene: MemoryScene, prepared: Prepared | null, selection: RecordSelection): Bounds | null {
  const curve = (edge: SceneEdge) => prepared?.curves.find((item) => item.edge === edge);
  if (selection.kind === "episode") return scene.hulls.find((hull) => hull.id === selection.id)?.bounds ?? null;
  if (selection.kind === "fact") {
    const edge = scene.edges.find((item) => item.fact?.id === selection.id);
    return edge ? curve(edge)?.bounds ?? bounds([edge.a, edge.b]) : null;
  }
  if (selection.kind === "entity") {
    const hulls = scene.hulls.filter((hull) => hull.members?.includes(selection.id));
    if (hulls.length) return hulls.sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height)[0].bounds;
    const edge = scene.edges.find((item) => item.fact && (item.fact.subject_id === selection.id || item.fact.object_id === selection.id));
    if (edge) return curve(edge)?.bounds ?? bounds([edge.a, edge.b]);
  }
  if (selection.kind === "crop") {
    const edge = scene.edges.find((item) => item.key === "parent-" + selection.id + selection.cropId);
    if (edge) return bounds([edge.a, edge.b]);
    const points = scene.nodes.filter((node) => recordKey(node.selection) === recordKey(selection));
    return points.length ? bounds(points) : null;
  }
  if (selection.kind === "image") {
    const root = scene.nodes.find((node) => node.selection?.kind === "image" && node.selection?.id === selection.id);
    if (!root) return null;
    const points = [root, ...scene.edges.filter((edge) => edge.a.x === root.x && edge.a.y === root.y &&
      edge.key.startsWith("parent-" + selection.id)).flatMap((edge) => [edge.a, edge.b])];
    return bounds(points);
  }
  const points = scene.nodes.filter((node) => recordKey(node.selection) === recordKey(selection));
  return points.length ? bounds(points) : null;
}

// Plane titles sit left of their planes at a constant size on screen, wrapped to TITLE.width; the overview keeps
// TITLE.room free on the left of the canvas for them.
const TITLE = { font: 14, line: 18, width: 118, gap: 26, room: 108 };

/** A plane's title: its lines, right-aligned just left of the middle of the plane's left edge, and their box. */
function planeTitle(plane: ScenePlane, t: Transform, link: boolean) {
  const lines: string[] = [], perLine = Math.floor(TITLE.width / (TITLE.font * 0.6));
  for (const word of (plane.title + (link ? " ↗" : "")).split(" ")) {
    const last = lines[lines.length - 1];
    if (last && (last + " " + word).length <= perLine) lines[lines.length - 1] = last + " " + word;
    else lines.push(word);
  }
  const [back, , , front] = plane.corners, right = (back.x + front.x) / 2 - TITLE.gap / t.scale, height = lines.length * TITLE.line / t.scale;
  return { lines, right, box: { x: right - TITLE.width / t.scale, y: (back.y + front.y) / 2 - height / 2, width: TITLE.width / t.scale, height } };
}

/** Node and hyperedge names use the same opaque, screen-sized label, even when zoomed out. */
function selectionLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, scale: number, maxWidth: number, linesLimit = 2): Bounds {
  const font = MMKG_STYLE.selectedLabelSize / scale, line = (MMKG_STYLE.selectedLabelSize + 6) / scale, padX = 9 / scale, padY = 6 / scale;
  const limit = Math.max(80, maxWidth - 18) / scale;
  ctx.font = `500 ${font}px system-ui`;
  const lines: string[] = [];
  let rest = text.trim();
  while (rest && lines.length < linesLimit) {
    if (ctx.measureText(rest).width <= limit) { lines.push(rest); rest = ""; break; }
    let end = 1;
    while (end < rest.length && ctx.measureText(rest.slice(0, end + 1) + "…").width <= limit) ++end;
    const space = rest.lastIndexOf(" ", end);
    if (space > end / 2) end = space;
    const last = lines.length === linesLimit - 1;
    lines.push(rest.slice(0, end).trimEnd() + (last ? "…" : ""));
    rest = rest.slice(end).trimStart();
  }
  if (!lines.length) lines.push("Untitled");
  const width = Math.max(...lines.map((label) => ctx.measureText(label).width)) + 2 * padX;
  const height = lines.length * line + 2 * padY;
  const box = { x: x - width / 2, y, width, height };
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#FFFCF5"; ctx.strokeStyle = "#CBBBA5"; ctx.lineWidth = 1 / scale;
  ctx.beginPath(); ctx.roundRect(box.x, box.y, width, height, 6 / scale); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#273448"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  lines.forEach((label, index) => ctx.fillText(label, x, y + padY + line * (index + .5)));
  ctx.textBaseline = "alphabetic";
  return box;
}

function distance(point: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

const VISUAL_ZOOM = 0.8;
const IMAGE_PIXELS = { root: 208, crop: 112, entity: 96 };

function focusTransform(box: Bounds, width: number, height: number): Transform {
  const scale = Math.max(.025, Math.min(4, (width * .5) / Math.max(120, box.width),
    (height * .5) / Math.max(120, box.height)));
  return { scale, x: width / 2 - (box.x + box.width / 2) * scale,
    y: height / 2 - (box.y + box.height / 2) * scale };
}

function thumbnail(cache: Map<string, HTMLImageElement>, failed: Set<string>, url: string, ready: () => void) {
  if (failed.has(url)) return null;
  const cached = cache.get(url);
  if (cached) return cached;
  const image = new Image();
  image.decoding = "async";
  let notified = false;
  const notify = () => { if (!notified) { notified = true; ready(); } };
  image.onload = () => { image.decode?.().catch(() => undefined).finally(notify); };
  image.onerror = () => { failed.add(url); cache.delete(url); notify(); };
  image.src = url;
  cache.set(url, image);
  setTimeout(notify, 100);
  return image;
}

export function StoredMemoryGraph({ snapshot, view, selection, onSelect, onView }: {
  snapshot: MemorySnapshot; view: ArchitectureView; selection: RecordSelection | null;
  /** Called with null when the selection is cleared (a click on empty canvas, or Escape) */
  onSelect: (selection: RecordSelection | null) => void;
  /** Opens a layer's own view from its plane in the overview */
  onView?: (view: ArchitectureView) => void;
}) {
  const scene = useMemo(() => memoryScene(snapshot, view), [snapshot, view]);
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const tooltip = useRef<HTMLDivElement>(null), percent = useRef<HTMLSpanElement>(null);
  const transform = useRef<Transform>({ x: 20, y: 20, scale: 1 });
  const screen = useRef({ width: 0, height: 0, dpr: 1 });
  const prepared = useRef<Prepared | null>(null), frame = useRef(0);
  const visible = useRef<{ nodes: SceneNode[]; curves: Curve[]; labels: LabelHit[] }>({ nodes: [], curves: [], labels: [] });
  const props = useRef({ selection, onSelect, onView, snapshot, scene });
  props.current = { selection, onSelect, onView, snapshot, scene };
  const lit = useRef<{ key: string; scene: MemoryScene | null; related: Set<string>; shown: boolean }>({ key: "", scene: null, related: new Set(), shown: false });
  const imageCache = useRef(new Map<string, HTMLImageElement>()), imageFailed = useRef(new Set<string>());
  const scheduleRef = useRef<() => void>(() => {});
  const pendingFocus = useRef<{ box: Bounds; selection: RecordSelection; scene: MemoryScene } | null>(null);
  const focusedSelection = useRef<RecordSelection | null>(null), focusedView = useRef<ArchitectureView | null>(null);
  const drag = useRef<{ x: number; y: number; start: Transform; moved: boolean } | null>(null);
  const pendingCamera = useRef<ReturnType<typeof cameras.get> | "opening">(undefined);

  /** Scale and offset that show box in the middle of the canvas (right of a free strip `room` wide), at most at 100%. */
  const framing = useCallback((box: Bounds, margin = 50, room = 0): Transform => {
    const { width, height } = screen.current, scale = Math.max(.025, Math.min(1, (width - 2 * margin - room) / Math.max(120, box.width), (height - 2 * margin) / Math.max(120, box.height)));
    return { scale, x: room / 2 + width / 2 - (box.x + box.width / 2) * scale, y: height / 2 - (box.y + box.height / 2) * scale };
  }, []);
  /** The whole scene; the overview keeps room on the left for its plane titles. */
  const opening = useCallback((): Transform => {
    const current = props.current.scene;
    return current.planes.length ? framing(current.bounds, 16, TITLE.room) : framing(current.bounds);
  }, [framing]);

  const draw = useCallback(() => {
    frame.current = 0;
    const ctx = canvas.current?.getContext("2d"), data = prepared.current;
    if (!ctx || !data) return;
    const { width, height, dpr } = screen.current, current = data.scene;
    if (!width || !height) return;
    const pending = pendingFocus.current;
    if (pending && pending.selection === props.current.selection && pending.scene === current) {
      transform.current = focusTransform(pending.box, width, height);
      focusedSelection.current = pending.selection;
      focusedView.current = view;
      pendingFocus.current = null;
    }
    const t = transform.current;
    const chosen = props.current.selection, litKey = `${chosen ? recordKey(chosen) : ""}@${props.current.snapshot.revision}`;
    if (lit.current.key !== litKey || lit.current.scene !== current) {
      lit.current = { key: litKey, scene: current, related: relatedKeys(props.current.snapshot.graph, chosen), shown: !!chosen && sceneShows(current, chosen) };
    }
    // A selection this view does not draw leaves the view as it is, instead of dimming everything.
    const selected = lit.current.shown ? chosen : null, selectedKey = selected ? recordKey(selected) : "";
    const related = selected ? lit.current.related : new Set<string>();
    const viewport = { x: -t.x / t.scale, y: -t.y / t.scale, width: width / t.scale, height: height / t.scale };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height);
    ctx.translate(t.x, t.y); ctx.scale(t.scale, t.scale);

    // Overview layers: tilted planes, back to front.
    for (const plane of current.planes) {
      ctx.beginPath(); plane.corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
      ctx.globalAlpha = .55; ctx.fillStyle = "#F3F4F6"; ctx.fill();
      ctx.globalAlpha = .75; ctx.strokeStyle = plane.color; ctx.lineWidth = 1.4 / t.scale; ctx.stroke();
    }

    const dense = current.hulls.length > 30, labels: MemoryScene["hulls"] = [];
    for (const hull of current.hulls) {
      const path = data.paths.get(hull.id), key = recordKey({ kind: "episode", id: hull.id });
      const active = key === selectedKey, member = related.has(key);
      if (path && overlaps(hull.bounds, viewport, 40)) {
        ctx.strokeStyle = hull.color; ctx.lineWidth = (active ? 2.2 : member ? 1.6 : 1) / t.scale;
        if (active || !dense || hull.fill) { ctx.globalAlpha = active ? .1 : hull.fill ?? .025; ctx.fillStyle = hull.color; ctx.fill(path); }
        ctx.globalAlpha = active ? .95 : member ? .7 : selected ? .05 : hull.alpha ?? (dense ? .3 : .6); ctx.stroke(path);
      }
      if (active && hull.label) labels.push(hull);     // an episode's description shows while it is selected
    }
    const curves = data.curves.filter((c) => overlaps(c.bounds, viewport, 15));
    for (const { edge, points } of curves) {
      const active = !!edge.fact && selected?.kind === "fact" && edge.fact.id === selected.id;
      const ends = edge.ends ?? [];
      const on = !active && !!selected && (ends.includes(selectedKey) || (!!edge.fact && selected.kind === "episode" && related.has(ends[1]) && related.has(ends[2])));
      ctx.globalAlpha = active ? 1 : on ? .85 : selected ? .1 : edge.alpha ?? .38;
      ctx.strokeStyle = active ? "#D4881C" : edge.color; ctx.lineWidth = (active ? 2.5 : on ? 1.6 : edge.width ?? 1) / t.scale;
      ctx.setLineDash(edge.dashed && t.scale > .35 ? [4 / t.scale, 6 / t.scale] : []);
      ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y); ctx.stroke();
      if (edge.arrow && (t.scale > .35 || active)) {
        const end = points[points.length - 1], prev = points[points.length - 2], angle = Math.atan2(end.y - prev.y, end.x - prev.x), size = 5 / t.scale;
        ctx.beginPath(); ctx.moveTo(end.x - size * Math.cos(angle - .5), end.y - size * Math.sin(angle - .5)); ctx.lineTo(end.x, end.y); ctx.lineTo(end.x - size * Math.cos(angle + .5), end.y - size * Math.sin(angle + .5)); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    const nodeLabels: { node: SceneNode; y: number; active: boolean }[] = [];
    const nodes = current.nodes.filter((n) => overlaps({ x: n.x, y: n.y, width: 0, height: 0 }, viewport, 75 / t.scale))
      .sort((a, b) => Number(recordKey(a.selection) === selectedKey) - Number(recordKey(b.selection) === selectedKey)), occupied = new Set<string>();
    for (const node of nodes) {
      const key = recordKey(node.selection), active = !!node.selection && key === selectedKey, highlight = !!node.selection && related.has(key);
      ctx.globalAlpha = selected && !highlight ? .45 : 1;
      const imageUrl = node.visual && (view === "tkg" || view === "image") && t.scale >= VISUAL_ZOOM
        ? memoryAsset(props.current.snapshot.memory.id, node.visual.imageId, node.visual.cropId) : "";
      const image = imageUrl ? thumbnail(imageCache.current, imageFailed.current, imageUrl, () => scheduleRef.current()) : null;
      const imageDrawn = !!image?.complete && image.naturalWidth > 0;
      const imagePixels = view === "image" ? (node.selection?.kind === "image" ? IMAGE_PIXELS.root : IMAGE_PIXELS.crop) : IMAGE_PIXELS.entity;
      const aspect = image ? image.naturalWidth / image.naturalHeight : 1;
      const longest = imagePixels / t.scale;
      const imageWidth = imageDrawn ? (aspect >= 1 ? longest : longest * aspect) : 0;
      const imageHeight = imageDrawn ? (aspect >= 1 ? longest / aspect : longest) : 0;
      const base = node.radius ?? 7;
      const radius = imageDrawn ? Math.max(imageWidth, imageHeight) / 2 : Math.max(active ? base + 2 : base, 1.4 / t.scale);
      if (imageDrawn && image) {
        if (highlight) {
          const alpha = ctx.globalAlpha;
          ctx.globalAlpha = .14; ctx.fillStyle = node.color;
          ctx.fillRect(node.x - imageWidth / 2 - 4 / t.scale, node.y - imageHeight / 2 - 4 / t.scale,
            imageWidth + 8 / t.scale, imageHeight + 8 / t.scale);
          ctx.globalAlpha = alpha;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(node.x - imageWidth / 2, node.y - imageHeight / 2, imageWidth, imageHeight);
        ctx.drawImage(image, node.x - imageWidth / 2, node.y - imageHeight / 2, imageWidth, imageHeight);
        ctx.strokeStyle = highlight ? "#D4881C" : node.color;
        ctx.lineWidth = (highlight ? 2.5 : 1.5) / t.scale;
        ctx.strokeRect(node.x - imageWidth / 2, node.y - imageHeight / 2, imageWidth, imageHeight);
      } else {
        ctx.strokeStyle = highlight ? "#D4881C" : node.color; ctx.lineWidth = (highlight ? 2 : 1.3) / t.scale;
        if (highlight) { const alpha = ctx.globalAlpha; ctx.globalAlpha = .16; ctx.fillStyle = node.color; ctx.beginPath(); ctx.arc(node.x, node.y, radius + 5 / t.scale, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = alpha; }
        if (node.shape === "square") {
          ctx.fillStyle = "#FFFFFF"; ctx.fillRect(node.x - radius, node.y - radius, radius * 2, radius * 2); ctx.strokeRect(node.x - radius, node.y - radius, radius * 2, radius * 2);
        } else {
          ctx.beginPath(); ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
          ctx.fillStyle = "#FFFFFF"; ctx.fill(); ctx.stroke();
        }
      }
      const size = current.labelSize ?? 11, cell = `${Math.floor((node.x * t.scale + t.x) / (size * 11))}:${Math.floor((node.y * t.scale + t.y) / (size * 2.2))}`;
      const labelOffset = imageDrawn ? imageHeight / 2 : radius;
      if (highlight || (!node.quiet && t.scale >= current.labelScale && nodes.length < 260 && !occupied.has(cell))) {
        occupied.add(cell);
        if (active) nodeLabels.push({ node, y: node.y + labelOffset + 7 / t.scale, active });
        else {
          ctx.globalAlpha = highlight ? 1 : .9; ctx.fillStyle = highlight ? "#273448" : "#555B66"; ctx.font = `${size / t.scale}px system-ui`; ctx.textAlign = "center";
          ctx.fillText(node.label.length > 24 ? node.label.slice(0, 23) + "…" : node.label, node.x, node.y + labelOffset + (size + 5) / t.scale);
        }
      }
    }
    // Paint selected labels last so graph lines and other nodes cannot cover their text.
    const labelHits: LabelHit[] = [];
    for (const { node, y, active } of nodeLabels.sort((a, b) => Number(a.active) - Number(b.active))) {
      const box = selectionLabel(ctx, node.label, node.x, y, t.scale, Math.min(active ? 300 : 220, width - 32), active ? 2 : 1);
      labelHits.push({ bounds: box, selection: node.selection!, label: node.label });
    }
    for (const hull of labels) {
      const box = selectionLabel(ctx, hull.label, hull.x, hull.y, t.scale, Math.min(300, width - 32));
      labelHits.push({ bounds: box, selection: { kind: "episode", id: hull.id }, label: hull.label });
    }
    for (const plane of current.planes) {
      const { lines, right, box } = planeTitle(plane, t, !!props.current.onView);
      ctx.globalAlpha = 1; ctx.textAlign = "right"; ctx.font = `600 ${TITLE.font / t.scale}px system-ui`; ctx.fillStyle = plane.color;
      lines.forEach((line, i) => ctx.fillText(line, right, box.y + ((i + 1) * TITLE.line - 3) / t.scale));
    }
    visible.current = { nodes, curves, labels: labelHits };
    if (percent.current) percent.current.textContent = Math.round(t.scale * 100) + "%";
    if (host.current) { host.current.dataset.scale = String(t.scale); host.current.dataset.graphTransform = `${t.x},${t.y},${t.scale}`; }
  }, [view]);
  const schedule = useCallback(() => { if (!frame.current) frame.current = requestAnimationFrame(draw); }, [draw]);
  scheduleRef.current = schedule;
  const applyCamera = useCallback(() => {
    const camera = pendingCamera.current, box = screen.current;
    if (!camera || !box.width || !box.height) return;
    transform.current = camera === "opening" ? opening() : { scale: camera.scale, x: box.width / 2 - camera.centerX * camera.scale, y: box.height / 2 - camera.centerY * camera.scale };
    pendingCamera.current = undefined;
  }, [opening]);
  useEffect(() => { prepared.current = prepare(scene); schedule(); }, [scene, schedule]);
  useEffect(() => { imageCache.current.clear(); imageFailed.current.clear(); schedule(); }, [snapshot.memory.id, schedule]);
  useEffect(() => { schedule(); }, [selection, schedule]);
  useEffect(() => {
    const key = snapshot.memory.id + ":" + view;
    pendingCamera.current = cameras.get(key) ?? "opening";
    applyCamera(); schedule();
    return () => { const t = transform.current, s = screen.current; if (s.width) cameras.set(key, { centerX: (s.width / 2 - t.x) / t.scale, centerY: (s.height / 2 - t.y) / t.scale, scale: t.scale }); };
  }, [snapshot.memory.id, view, applyCamera, schedule]);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const resize = () => {
      const box = element.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2), old = screen.current, t = transform.current;
      // Hidden tabs report a zero-sized box. Keep the last visible camera and dimensions:
      // subtracting half that size here used to shift the graph up/left on every return.
      if (box.width <= 0 || box.height <= 0) return;
      screen.current = { width: box.width, height: box.height, dpr };
      if (pendingCamera.current) applyCamera();
      else if (old.width) transform.current = { ...t, x: t.x + (box.width - old.width) / 2, y: t.y + (box.height - old.height) / 2 };
      if (canvas.current) { canvas.current.width = Math.round(box.width * dpr); canvas.current.height = Math.round(box.height * dpr); } schedule();
    };
    const observer = new ResizeObserver(resize); observer.observe(element); resize();
    return () => { observer.disconnect(); cancelAnimationFrame(frame.current); frame.current = 0; };
  }, [applyCamera, schedule]);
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
    if (props.current.onView) for (const plane of props.current.scene.planes) {
      const { box } = planeTitle(plane, t, true);
      if (point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height) return { view: plane.view, label: `Open ${plane.title}` };
    }
    for (const label of [...visible.current.labels].reverse()) {
      const b = label.bounds;
      if (point.x >= b.x && point.x <= b.x + b.width && point.y >= b.y && point.y <= b.y + b.height) return { selection: label.selection, label: label.label };
    }
    for (const node of [...visible.current.nodes].reverse()) {
      const visualRadius = node.visual && (view === "tkg" || view === "image") && t.scale >= VISUAL_ZOOM
        ? (view === "image" ? (node.selection?.kind === "image" ? IMAGE_PIXELS.root : IMAGE_PIXELS.crop) : IMAGE_PIXELS.entity) / t.scale / 2 : 0;
      if (Math.hypot(node.x - point.x, node.y - point.y) <= Math.max(12 / t.scale, (node.radius ?? 7) + 3, visualRadius)) return node.inert || !node.selection ? { label: node.label } : { selection: node.selection, label: node.label };
    }
    let best: Curve | null = null, closest = 7 / t.scale;
    for (const curve of visible.current.curves) {
      if ((!curve.edge.fact && !curve.edge.label) || !overlaps(curve.bounds, { ...point, width: 0, height: 0 }, closest)) continue;
      for (let i = 1; i < curve.points.length; i++) { const d = distance(point, curve.points[i - 1], curve.points[i]); if (d < closest) { closest = d; best = curve; } }
    }
    if (best?.edge.fact) return { selection: { kind: "fact", id: best.edge.fact.id }, label: best.edge.fact.predicate, fact: best.edge.fact };
    if (best?.edge.label) return { label: best.edge.label };
    const ctx = canvas.current?.getContext("2d"), paths = prepared.current?.paths;
    if (!ctx || !paths || props.current.scene.planes.length) return null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);               // test against outlines in scene coordinates; draw() sets its own transform
    let inner: MemoryScene["hulls"][number] | null = null;
    for (const hull of props.current.scene.hulls) {
      const b = hull.bounds, path = paths.get(hull.id);
      if (point.x < b.x || point.x > b.x + b.width || point.y < b.y || point.y > b.y + b.height || !path || !ctx.isPointInPath(path, point.x, point.y)) continue;
      if (!inner || b.width * b.height < inner.bounds.width * inner.bounds.height) inner = hull;
    }
    return inner && { selection: { kind: "episode", id: inner.id }, label: inner.label };
  }
  function pointer(event: React.PointerEvent<HTMLDivElement>) { const box = event.currentTarget.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; }
  function fit(box: Bounds) { transform.current = framing(box); schedule(); }
  useEffect(() => {
    if (!selection) { focusedSelection.current = null; focusedView.current = null; pendingFocus.current = null; return; }
    if (focusedSelection.current === selection && focusedView.current === view) return;
    const box = focusTarget(scene, prepared.current, selection);
    if (!box) return;
    pendingFocus.current = { box, selection, scene };
    schedule();
  }, [selection, view, scene, schedule]);
  function locate() {
    if (!selection) return;
    const key = recordKey(selection);
    let box: Bounds | undefined;
    if (selection.kind === "fact") { const points = prepared.current?.curves.find((c) => c.edge.fact?.id === selection.id)?.points; if (points) box = bounds(points); }
    else if (selection.kind === "episode") box = scene.hulls.find((h) => h.id === selection.id)?.bounds;
    if (!box) { const points = scene.nodes.filter((n) => recordKey(n.selection) === key); if (points.length) box = bounds(points); }
    if (box) fit(box);
  }

  return <div className="relative h-[max(420px,calc(100dvh-310px))] overflow-hidden rounded-xl border border-[#E3DDD4] bg-white">
    <div ref={host} aria-label="Memory graph canvas" tabIndex={0} className="absolute inset-0 touch-none select-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#8EB5EF]"
      style={{ cursor: "grab" }}
      onPointerDown={(event) => { if (event.button !== 0) return; const p = pointer(event); event.currentTarget.setPointerCapture(event.pointerId); drag.current = { ...p, start: { ...transform.current }, moved: false }; }}
      onPointerMove={(event) => {
        const p = pointer(event), start = drag.current;
        if (start) {
          if (Math.hypot(p.x - start.x, p.y - start.y) > 4) start.moved = true;
          if (start.moved) { transform.current = { ...start.start, x: start.start.x + p.x - start.x, y: start.start.y + p.y - start.y }; event.currentTarget.style.cursor = "grabbing"; if (tooltip.current) tooltip.current.hidden = true; schedule(); }
          return;
        }
        const target = hit(p.x, p.y); event.currentTarget.style.cursor = target && !("selection" in target || "view" in target) ? "default" : target ? "pointer" : "grab";
        if (tooltip.current) {
          tooltip.current.hidden = !target;
          if (target) {
            const f = "fact" in target ? target.fact : undefined, dates = f?.evidence.map((e) => e.observed_date).filter(Boolean) ?? [];
            tooltip.current.textContent = f ? `${f.predicate}\nt_obs: ${Array.from(new Set(dates)).join(", ") || "unset"}\nt_start: ${f.valid_time?.date ?? f.valid_time?.start ?? "unset"}\nt_end: ${f.valid_time?.date ?? f.valid_time?.end ?? "unset"}\nClick to edit edge` : target.label;
            tooltip.current.style.left = Math.max(8, Math.min(p.x + 12, screen.current.width - 255)) + "px"; tooltip.current.style.top = Math.max(8, Math.min(p.y + 12, screen.current.height - 125)) + "px";
          }
        }
      }}
      onPointerUp={(event) => {
        const start = drag.current; drag.current = null; event.currentTarget.style.cursor = "grab";
        if (start && !start.moved) {
          const p = pointer(event), target = hit(p.x, p.y);
          if (target && "view" in target) props.current.onView?.(target.view);
          else if (target && "selection" in target) props.current.onSelect(target.selection);
          else if (!target && props.current.selection) props.current.onSelect(null);
        }
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={() => { drag.current = null; if (host.current) host.current.style.cursor = "grab"; }}
      onPointerLeave={() => { if (tooltip.current) tooltip.current.hidden = true; }}
      onDoubleClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); zoom(1.4, event.clientX - box.left, event.clientY - box.top); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && props.current.selection) { event.preventDefault(); props.current.onSelect(null); }
        else if (["+", "=", "-"].includes(event.key)) { event.preventDefault(); zoom(event.key === "-" ? 1 / 1.25 : 1.25, screen.current.width / 2, screen.current.height / 2); }
        else if (event.key.startsWith("Arrow")) { event.preventDefault(); transform.current = { ...transform.current, x: transform.current.x + (event.key === "ArrowLeft" ? 50 : event.key === "ArrowRight" ? -50 : 0), y: transform.current.y + (event.key === "ArrowUp" ? 50 : event.key === "ArrowDown" ? -50 : 0) }; schedule(); }
      }}>
      <canvas ref={canvas} aria-label="Stored memory graph. Drag to pan, scroll to zoom. Select a node or connection for details below." className="absolute inset-0 h-full w-full" />
    </div>
    {!scene.nodes.length && <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8 text-center text-[12px] text-[#61666D]">{view === "image" ? "This memory has no images yet." : "No committed graph yet. Import a memory or replay a history."}</div>}
    <div ref={tooltip} hidden className="pointer-events-none absolute z-10 max-w-[245px] whitespace-pre-line rounded-lg border border-[#CED0D3] bg-[#F4F4F5]/95 px-3 py-2 text-[11px] leading-relaxed text-[#162C4A] shadow-xl" />
    <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-lg border border-[#D4D6D8] bg-[#F4F4F5]/95 p-1 shadow-lg">
      <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.25, screen.current.width / 2, screen.current.height / 2)} className="h-7 w-7 rounded text-[#162A47] hover:bg-[#E0E1E3]">−</button>
      <span ref={percent} className="w-10 text-center font-mono text-[10px] text-[#595D64]">100%</span>
      <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25, screen.current.width / 2, screen.current.height / 2)} className="h-7 w-7 rounded text-[#162A47] hover:bg-[#E0E1E3]">+</button>
      <button type="button" onClick={() => { transform.current = opening(); schedule(); }} className="border-l border-[#D4D6D8] px-2 text-[10px] text-[#4F5359]">Reset</button>
      <button type="button" onClick={() => { transform.current = opening(); schedule(); }} className="px-2 text-[10px] text-[#4F5359]">Fit</button>
      {selection && <button type="button" onClick={locate} className="border-l border-[#D4D6D8] px-2 text-[10px] text-[#0E3361]">Locate</button>}
    </div>
  </div>;
}
