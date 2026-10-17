export type EvidenceImage = { id: string; caption: string; src?: string };
export type ProvenanceTurn = {
  id: string; sessionId: string; sessionTitle: string; ordinal: number;
  timestamp: string; topic: string; user: string; assistant: string; images: EvidenceImage[];
};
export type TextHit = { id: string; score: number; turnIds: string[] };
export type ImageHit = { imageId: string; score: number; turnIds: string[] };
export type EvidenceTurn = ProvenanceTurn & { textRanks: number[]; imageRanks: number[] };
export type FactualNote = { id: string; title: string; sessionId: string; sessionTitle: string; turns: EvidenceTurn[] };
export type FactualEvidence = { notes: FactualNote[]; imageRanks: Map<string, number>; textHitCount: number; imageHitCount: number; sourceCount: number; turnCount: number };
export type CommunityNode = { id: string; label: string; crop?: { src: string; caption: string; imageId: string } };
export type CommunityEdge = { subject: string; object: string; relation: string; observed: string; start: string; end?: string };
export type CommunityNote = { id: string; title: string; summary: string; start: string; end: string; nodes: CommunityNode[]; edges: CommunityEdge[] };

/** Expand retrieved provenance once, deduplicate, then group contiguous turns.
 * Neighbor lookup is session-local; expansion never recursively adds context.
 */
export function buildFactualEvidence(turns: ProvenanceTurn[], textHits: TextHit[], imageHits: ImageHit[], limit = 5): FactualEvidence {
  const texts = textHits.slice(0, limit), images = imageHits.slice(0, limit);
  const byId = new Map(turns.map((t) => [t.id, t]));
  const sessions = new Map<string, ProvenanceTurn[]>();
  for (const turn of turns) sessions.set(turn.sessionId, [...(sessions.get(turn.sessionId) ?? []), turn]);
  for (const session of sessions.values()) session.sort((a, b) => a.ordinal - b.ordinal);
  const sourceIds = new Set([...texts, ...images].flatMap((hit) => hit.turnIds).filter((id) => byId.has(id)));
  const selected = new Set(sourceIds);
  for (const session of sessions.values()) for (let index = 0; index < session.length; index++) {
    if (!sourceIds.has(session[index].id)) continue;
    if (index > 0) selected.add(session[index - 1].id);
    if (index + 1 < session.length) selected.add(session[index + 1].id);
  }
  const groups: EvidenceTurn[][] = [];
  for (const session of sessions.values()) {
    let current: EvidenceTurn[] = [];
    for (const turn of session) {
      if (!selected.has(turn.id)) { current = []; continue; }
      if (!current.length || current[current.length - 1].ordinal + 1 !== turn.ordinal) { current = []; groups.push(current); }
      current.push({ ...turn,
        textRanks: texts.flatMap((hit, i) => hit.turnIds.includes(turn.id) ? [i + 1] : []),
        imageRanks: images.flatMap((hit, i) => hit.turnIds.includes(turn.id) ? [i + 1] : []),
      });
    }
  }
  groups.sort((a, b) => a[0].timestamp.localeCompare(b[0].timestamp) || a[0].sessionId.localeCompare(b[0].sessionId));
  return {
    notes: groups.map((group, index) => ({ id: `F${index + 1}`, title: (group.find((t) => t.textRanks.length || t.imageRanks.length) ?? group[0]).topic, sessionId: group[0].sessionId, sessionTitle: group[0].sessionTitle, turns: group })),
    imageRanks: new Map(images.map((hit, i) => [hit.imageId, i + 1])), textHitCount: texts.length,
    imageHitCount: images.length, sourceCount: sourceIds.size, turnCount: selected.size,
  };
}

export function noteDate(timestamp: string) {
  const [year, month, day] = timestamp.slice(0, 10).split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month - 1]} ${day}, ${year}`;
}
