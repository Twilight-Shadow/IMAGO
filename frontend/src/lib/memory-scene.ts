import type { ArchitectureView } from "./architecture";
import type { FactRecord, MemorySnapshot, RecordSelection } from "./memory-api";
import { hyperedgeHull } from "../components/LayerViz";

export type Point = { x: number; y: number };
export type SceneNode = Point & { key: string; label: string; color: string; selection: RecordSelection; episode?: boolean };
export type SceneEdge = { a: Point; b: Point; color: string; dashed?: boolean; arrow?: boolean; key: string; fact?: FactRecord; bend?: number };
export type SceneHull = { id: string; path: string; label: string; color: string; x: number; y: number };

function sceneFor(graph: MemorySnapshot["graph"], view: ArchitectureView) {
  const nodes: SceneNode[] = [], edges: SceneEdge[] = [];
  const hulls: SceneHull[] = [];
  // Pack entities by their first episode. Shared entities retain one identity;
  // every enclosure is recomputed from the complete, actual membership list.
  const positions = new Map<string, Point>();
  const ordered = [...graph.entity].sort((a, b) => a.id.localeCompare(b.id));
  const episodes = [...graph.episode].sort((a, b) => a.id.localeCompare(b.id));
  let clusterX = 60, clusterY = 70, rowHeight = 0, extent = 700;
  const place = (ids: string[]) => {
    const unplaced = ids.filter((id) => !positions.has(id)).sort();
    if (!unplaced.length) return;
    const columns = Math.min(5, Math.ceil(Math.sqrt(unplaced.length)));
    const w = columns * 145 + 60, h = Math.ceil(unplaced.length / columns) * 105 + 90;
    if (clusterX > 60 && clusterX + w > 2400) { clusterX = 60; clusterY += rowHeight; rowHeight = 0; }
    unplaced.forEach((id, index) => positions.set(id, { x: clusterX + 35 + (index % columns) * 145, y: clusterY + 35 + Math.floor(index / columns) * 105 }));
    extent = Math.max(extent, clusterX + w); clusterX += w; rowHeight = Math.max(rowHeight, h);
  };
  episodes.forEach((e) => place(e.bindings.map((b) => b.entity_id)));
  for (let i = 0; i < ordered.length; i += 20) place(ordered.slice(i, i + 20).map((e) => e.id));
  const baseHeight = Math.max(260, clusterY + rowHeight);
  const overview = view === "overview";
  let width = extent;
  let height = 200;
  const factOffset = overview ? baseHeight + 100 : 0;
  const imageOffset = overview ? factOffset + baseHeight + 160 : 0;

  if (overview || view === "episodic") {
    for (const entity of ordered) nodes.push({ ...positions.get(entity.id)!, key: "hg-" + entity.id, label: entity.name, color: "#BDD2EF", selection: { kind: "entity", id: entity.id } });
    episodes.forEach((episode, index) => {
      const color = ["#96C880", "#8AB4ED", "#BC9ADB"][index % 3];
      const points = episode.bindings.map((b) => positions.get(b.entity_id)).filter((p): p is Point => !!p);
      if (points.length) hulls.push({ id: episode.id, color, path: hyperedgeHull(points, 36), label: episode.description,
        x: Math.min(...points.map((p) => p.x)), y: Math.min(...points.map((p) => p.y)) - 47 });
    });
    height = baseHeight;
  }
  if (overview || view === "tkg") {
    const shifted = (id: string) => { const p = positions.get(id)!; return { x: p.x, y: p.y + factOffset }; };
    for (const entity of ordered) {
      const point = shifted(entity.id);
      nodes.push({ ...point, key: "tkg-" + entity.id, label: entity.name, color: "#88D3BC", selection: { kind: "entity", id: entity.id } });
      if (overview) edges.push({ key: "same-" + entity.id, a: positions.get(entity.id)!, b: point, color: "#667D9E", dashed: true });
    }
    for (const fact of graph.fact) {
      if (positions.has(fact.subject_id) && positions.has(fact.object_id)) edges.push({ key: "fact-" + fact.id, a: shifted(fact.subject_id), b: shifted(fact.object_id), color: "#8399B7", arrow: true, fact });
    }
    height = Math.max(height, factOffset + baseHeight);
  }
  if (overview || view === "image") {
    let left = 60, top = imageOffset + 60, rowHeight = 0;
    const regions = new Map<string, Point>();
    for (const image of graph.image) {
      const children = new Map<string, string[]>();
      image.crops.forEach((crop) => children.set(crop.parent_id, [...(children.get(crop.parent_id) ?? []), crop.id]));
      const treePositions = new Map<string, Point>();
      let leaf = 0, maxDepth = 0;
      const layout = (id: string, depth: number): number => {
        maxDepth = Math.max(maxDepth, depth);
        const branch = children.get(id) ?? [];
        const childXs = branch.map((key) => layout(key, depth + 1));
        const x = childXs.length ? childXs.reduce((a, b) => a + b, 0) / childXs.length : 30 + leaf++ * 65;
        treePositions.set(id, { x, y: depth * 100 });
        return x;
      };
      layout(image.root_id, 0);
      const treeWidth = Math.max(250, leaf * 65 + 60);
      if (left > 60 && left + treeWidth > 2700) { left = 60; top += rowHeight + 160; rowHeight = 0; }
      const absolute = (id: string) => { const p = treePositions.get(id)!; return { x: p.x + left, y: p.y + top }; };
      const root = absolute(image.root_id); regions.set(image.id + ":" + image.root_id, root);
      nodes.push({ ...root, key: "image-" + image.id, label: image.caption || image.id, color: "#ECC17E", selection: { kind: "image", id: image.id } });
      for (const crop of image.crops) {
        const point = absolute(crop.id);
        regions.set(image.id + ":" + crop.id, point);
        nodes.push({ ...point, key: "crop-" + image.id + crop.id, label: crop.labels.join(", "), color: "#D4A85E", selection: { kind: "crop", id: image.id, cropId: crop.id } });
        edges.push({ key: "parent-" + image.id + crop.id, a: absolute(crop.parent_id), b: point, color: "#A78E66", arrow: true });
      }
      rowHeight = Math.max(rowHeight, maxDepth * 100 + 80);
      width = Math.max(width, left + treeWidth + 50);
      height = Math.max(height, top + rowHeight + 100);
      left += treeWidth + 80;
    }
    if (overview) for (const link of graph.alignment) {
      const a = positions.get(link.entity_id), b = regions.get(link.image_id + ":" + link.crop_id);
      if (a && b) edges.push({ key: "align-" + link.id, a: { x: a.x, y: a.y + factOffset }, b, color: "#B49967", dashed: true });
    }
  }
  const parallel = new Map<string, SceneEdge[]>();
  for (const edge of edges) if (edge.fact) {
    const key = [edge.fact.subject_id, edge.fact.object_id].sort().join(":");
    parallel.set(key, [...(parallel.get(key) ?? []), edge]);
  }
  for (const group of parallel.values()) group.forEach((edge, i) => {
    const canonical = edge.fact!.subject_id <= edge.fact!.object_id ? 1 : -1;
    edge.bend = (i - (group.length - 1) / 2) * 34 * canonical;
  });
  return { nodes, edges, hulls, width, height: Math.max(400, height) };
}

export type MemoryScene = ReturnType<typeof sceneFor>;
const cache = new WeakMap<MemorySnapshot["graph"], Map<ArchitectureView, MemoryScene>>();
export function memoryScene(graph: MemorySnapshot["graph"], view: ArchitectureView) {
  let views = cache.get(graph);
  if (!views) { views = new Map(); cache.set(graph, views); }
  let scene = views.get(view);
  if (!scene) { scene = sceneFor(graph, view); views.set(view, scene); }
  return scene;
}
