/** Evidence of one answered question, as returned by the memory backend's QA job. */
export type EvidenceImage = { id: string; role: string; stored: boolean; caption: string };
export type EvidenceTurn = {
  id: string; date: string; session_id: string | null; ordinal: number;
  messages: { role: string; speaker: string; text: string }[];
  images: EvidenceImage[]; reasons?: { kind: string; id?: string }[];
};
export type CommunityNode = { kind: "entity" | "episode" | "segment"; id: string; name: string; score: number };
export type CommunityEdge = { directed?: boolean; kind?: "fact" | "association"; id: string; subject: string; object: string; relation: string; text: string; observed: string; valid_time: { start?: string | null; end?: string | null; date?: string } | null };
export type RetrievalEvidence = {
  requested_route: "fact" | "context" | "both"; executed_route: "fact" | "context" | "both"; echo_called: boolean;
  /** The planner's judgement of what the answer needs from memory, which decides the route */
  need?: string;
  timing: { planner: number; retrieval: number; echo?: number | null; total: number; reader?: number };
  factual: {
    turns: EvidenceTurn[]; facts: { id: string; text: string; turn_ids: string[] }[];
    images: { image_id: string; turn_id: string | null; score: number }[]; retrieved_images: string[];
    /** IDs are assigned before generation and remain fixed when used cards move to the top. */
    blocks?: { id: string; turn_ids: string[]; used: boolean }[];
    used_ids?: string[];
  };
  background: null | {
    status: "ok" | "no_seeds" | "empty_memory"; model?: string; seconds?: number;
    seeds?: { id: string; name: string; kind: string }[]; visual_seeds?: { id: string; name: string; kind: string }[];
    nodes?: CommunityNode[]; turns?: number;
    edges?: CommunityEdge[]; crops?: Record<string, { image_id: string; crop_id: string }[]>;
  };
};

export type NoteTurn = EvidenceTurn & { factRanks: number[]; imageRanks: number[] };
export type FactualNote = { id: string; sessionId: string; turns: NoteTurn[]; used: boolean };
export type CommunityNote = { id: string; seeds: Set<string>; entities: CommunityNode[] };
export type EvidenceNotes = { factual: FactualNote[]; background: CommunityNote[] };

const order = (a: EvidenceTurn, b: EvidenceTurn) => a.date.localeCompare(b.date) || (a.session_id ?? "").localeCompare(b.session_id ?? "") || a.ordinal - b.ordinal;

/** Factual notes: retrieved provenance turns (already expanded by one neighbour) grouped into
 *  consecutive turns of one session. Background: the one ECHO community of the question. */
export function buildNotes(evidence: RetrievalEvidence | null): EvidenceNotes {
  if (!evidence) return { factual: [], background: [] };
  const { facts, images } = evidence.factual;
  const turns = [...evidence.factual.turns].sort(order);
  let factual: FactualNote[] = [];
  let group: NoteTurn[] = [];
  for (const turn of turns) {
    const last = group[group.length - 1];
    if (!last || last.session_id !== turn.session_id || last.ordinal + 1 !== turn.ordinal) {
      group = [];
      factual.push({ id: `F${factual.length + 1}`, sessionId: turn.session_id ?? "unknown session", turns: group, used: false });
    }
    group.push({ ...turn,
      factRanks: facts.flatMap((fact, i) => fact.turn_ids.includes(turn.id) ? [i + 1] : []),
      imageRanks: images.flatMap((hit, i) => hit.turn_id === turn.id ? [i + 1] : []) });
  }
  if (evidence.factual.blocks) {
    const indexed = new Map(factual.flatMap((note) => note.turns.map((turn) => [turn.id, turn] as const)));
    factual = evidence.factual.blocks.flatMap((block) => {
      const members = block.turn_ids.flatMap((id) => { const turn = indexed.get(id); return turn ? [turn] : []; });
      return members.length ? [{ id: block.id, sessionId: members[0].session_id ?? "unknown session", turns: members, used: block.used === true }] : [];
    });
    // Stable sorting preserves the retrieval chronology inside both groups and never renumbers IDs.
    factual.sort((a, b) => Number(b.used) - Number(a.used));
  }
  const bg = evidence.background;
  const entities = bg?.nodes ?? [];
  const background = bg?.status === "ok" && entities.length
    ? [{ id: "B1", seeds: new Set((bg.seeds ?? []).map((seed) => seed.id)), entities }] : [];
  return { factual, background };
}

export function noteDate(timestamp: string) {
  const [year, month, day] = timestamp.slice(0, 10).split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month - 1]} ${day}, ${year}`;
}
