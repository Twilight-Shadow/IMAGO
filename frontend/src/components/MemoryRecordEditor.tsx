"use client";

import { useEffect, useMemo, useState } from "react";
import { memoryAsset, memoryGet, memoryPost, type MemorySnapshot, type RecordSelection } from "@/lib/memory-api";

const input = "mt-1 w-full rounded-md border border-[#3B506E] bg-[#101827] px-2.5 py-2 text-[12px] text-[#DFE8F6] outline-none focus:border-[#92B9EE] disabled:opacity-50";
const lines = (text: string) => text.split("\n").map((v) => v.trim()).filter(Boolean);

export function MemoryRecordEditor({ snapshot, selection, disabled, onSaved, onDirty }: {
  snapshot: MemorySnapshot; selection: RecordSelection; disabled: boolean;
  onSaved: () => Promise<void>; onDirty: (value: boolean) => void;
}) {
  const entity = selection.kind === "entity" ? snapshot.graph.entity.find((r) => r.id === selection.id) : undefined;
  const episode = selection.kind === "episode" ? snapshot.graph.episode.find((r) => r.id === selection.id) : undefined;
  const fact = selection.kind === "fact" ? snapshot.graph.fact.find((r) => r.id === selection.id) : undefined;
  const image = ["image", "crop"].includes(selection.kind) ? snapshot.graph.image.find((r) => r.id === selection.id) : undefined;
  const crop = selection.kind === "crop" ? image?.crops.find((r) => r.id === selection.cropId) : undefined;
  const initial = {
    name: entity?.name ?? "", aliases: entity?.aliases?.join("\n") ?? "",
    description: episode?.description ?? "",
    members: episode?.bindings.map((b) => b.entity_id) ?? [],
    subject_id: fact?.subject_id ?? "", object_id: fact?.object_id ?? "", predicate: fact?.predicate ?? "",
    observed: fact?.evidence.map((e) => e.observed_date ?? "") ?? [],
    start: fact?.valid_time?.date ?? fact?.valid_time?.start ?? "", end: fact?.valid_time?.date ?? fact?.valid_time?.end ?? "",
    caption: image?.caption ?? "", labels: crop?.labels.join("\n") ?? "", parent_id: crop?.parent_id ?? "",
  };
  const [draft, setDraft] = useState(initial);
  const [base] = useState(initial);
  const [revision] = useState(snapshot.revision);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [memberQuery, setMemberQuery] = useState("");
  const entities = useMemo(() => new Map(snapshot.graph.entity.map((e) => [e.id, e])), [snapshot.graph.entity]);
  const memberIds = useMemo(() => new Set(draft.members), [draft.members]);
  const availableMembers = useMemo(() => snapshot.graph.entity.filter((e) => !memberIds.has(e.id) && `${e.name} ${e.id} ${e.aliases?.join(" ") ?? ""}`.toLowerCase().includes(memberQuery.toLowerCase())), [snapshot.graph.entity, memberIds, memberQuery]);
  const [source, setSource] = useState<{ user: string; assistant: string; date: string } | null>(null);
  const [imageError, setImageError] = useState(false);
  const dirty = JSON.stringify(base) !== JSON.stringify(draft);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save() {
    setSaving(true); setError("");
    try {
      const all: Record<string, unknown> = entity ? { name: draft.name, aliases: lines(draft.aliases) }
        : episode ? { description: draft.description, members: draft.members }
        : fact ? { subject_id: draft.subject_id, object_id: draft.object_id, predicate: draft.predicate }
        : crop ? { crop_id: crop.id, labels: lines(draft.labels), parent_id: draft.parent_id }
        : { caption: draft.caption };
      // Submit only changed fields; a membership-only edit needs no embedding request.
      const previous: Record<string, unknown> = entity ? { name: base.name, aliases: lines(base.aliases) }
        : episode ? { description: base.description, members: base.members }
        : fact ? { subject_id: base.subject_id, object_id: base.object_id, predicate: base.predicate }
        : crop ? { labels: lines(base.labels), parent_id: base.parent_id } : { caption: base.caption };
      const patch = Object.fromEntries(Object.entries(all).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(previous[key])));
      if (fact) {
        if (JSON.stringify(draft.observed) !== JSON.stringify(base.observed)) patch.observed_dates = draft.observed.map((date) => date.trim());
        if (draft.start !== base.start || draft.end !== base.end) {
          patch.valid_time = draft.start.trim() || draft.end.trim() ? { start: draft.start.trim() || null, end: draft.end.trim() || null } : null;
        }
      }
      await memoryPost({ op: "revise", memory_id: snapshot.memory.id, kind: selection.kind, id: selection.id, revision, patch });
      await onSaved();
      onDirty(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save changes"); }
    finally { setSaving(false); }
  }

  const sourceIds = entity?.source_turn_ids ?? episode?.source_turn_ids ?? fact?.evidence.map((e) => e.source_turn_id) ?? (image?.turn_id ? [image.turn_id] : []);
  const textField = (label: string, key: "name" | "aliases" | "description" | "predicate" | "caption" | "labels", multiline = false) => <label className="block text-[10px] text-[#9AAFCB]">{label}
    {multiline ? <textarea value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} rows={key === "description" || key === "caption" ? 4 : 2} className={input} />
      : <input value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} className={input} />}</label>;
  const endpoint = (label: string, key: "subject_id" | "object_id") => <label className="block text-[10px] text-[#9AAFCB]">{label}<select value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} className={input}>{snapshot.graph.entity.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>;
  const timeField = (label: string, key: "start" | "end") => <label className="block text-[10px] text-[#9AAFCB]">{label}<input aria-label={label} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} placeholder="YYYY-MM-DD · unset" maxLength={10} className={`${input} font-mono`} /></label>;

  return <section className="space-y-3 p-4" aria-label="Revise memory record">
    <div className="flex items-center justify-between"><h3 className="text-[13px] font-medium text-[#E2EBF7]">Revise {episode ? "episode hyperedge" : selection.kind === "crop" ? "image region" : selection.kind}</h3><span className="text-[9px] text-[#8AA0BE]">revision {revision}</span></div>
    <p className="break-all font-mono text-[9px] text-[#6E86A8]">{selection.cropId ?? selection.id}</p>
    <fieldset disabled={disabled || saving} className="space-y-3 disabled:opacity-60">
      {entity && <>{textField("Name", "name")}{textField("Aliases · one per line", "aliases", true)}</>}
      {episode && <>{textField("Description", "description", true)}
        <div className="space-y-2"><div className="text-[10px] text-[#9AAFCB]">Hyperedge members · {draft.members.length} selected</div>
          <div className="max-h-64 space-y-2 overflow-y-auto scroll-dark">
            {draft.members.map((id) => { const name = entities.get(id)?.name ?? id; return <div key={id} className="rounded border border-[#2D3D54] p-2">
              <div className="flex items-center gap-2"><span title={id} className="min-w-0 flex-1 break-words text-[11px] text-[#C6D5E9]">{name}</span><button type="button" aria-label={`Remove member ${name}`} onClick={() => setDraft({ ...draft, members: draft.members.filter((mid) => mid !== id) })} className="shrink-0 px-1 text-[10px] text-[#B7CBE5] hover:text-white">Remove</button></div>
            </div>; })}
          </div>
          {!draft.members.length && <p className="text-[10px] text-amber-200">Add at least one member before saving.</p>}
          <input aria-label="Find hyperedge members" value={memberQuery} onChange={(e) => setMemberQuery(e.target.value)} placeholder="Find an entity to add…" className={input} />
          <div className="max-h-36 space-y-1 overflow-y-auto scroll-dark rounded border border-[#2D3D54] p-2">
            {availableMembers.slice(0, 30).map((e) => <button key={e.id} type="button" aria-label={`Add member ${e.name}`} onClick={() => setDraft({ ...draft, members: [...draft.members, e.id] })} className="flex w-full items-center gap-2 rounded px-1 py-1.5 text-left text-[11px] text-[#C6D5E9] hover:bg-[#24354E]"><span className="min-w-0 flex-1 truncate" title={e.id}>{e.name}</span><span className="text-[#8EB5EF]">+ Add</span></button>)}
            {!availableMembers.length && <p className="text-[10px] text-[#8198B9]">No matching entities to add.</p>}
            {availableMembers.length > 30 && <p className="text-[9px] text-[#8198B9]">Showing 30 of {availableMembers.length}. Refine your search to find more.</p>}
          </div>
        </div></>}
      {fact && <>{endpoint("Subject", "subject_id")}{textField("Relation name", "predicate")}{endpoint("Object", "object_id")}
        <div className="space-y-3 rounded-lg border border-[#30425C] p-3">
          {draft.observed.map((date, index) => <label key={index} className="block text-[10px] text-[#9AAFCB]">t_obs · Observed at{draft.observed.length > 1 ? ` · ${fact.evidence[index].source_turn_id}` : ""}<input aria-label={`t_obs · Observed at${draft.observed.length > 1 ? ` · ${index + 1}` : ""}`} value={date} onChange={(e) => setDraft({ ...draft, observed: draft.observed.map((old, i) => i === index ? e.target.value : old) })} placeholder="YYYY-MM-DD" maxLength={10} className={`${input} font-mono`} /></label>)}
          <div className="grid grid-cols-2 gap-2">{timeField("t_start · Valid from", "start")}{timeField("t_end · Valid until", "end")}</div>
          <p className="text-[9px] leading-relaxed text-[#7F97B8]">Year, month or day precision. Leave an endpoint empty for an open interval.</p>
        </div></>}
      {image && <>
        {imageError ? <p className="rounded bg-[#243149] p-3 text-[11px] text-[#9AAFCB]">Image unavailable. Import a memory ZIP with its image assets.</p>
          // Assets come from the validated memory endpoint; preserve original dimensions.
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={memoryAsset(snapshot.memory.id, image.id, crop?.id)} alt={crop?.labels.join(", ") || image.caption || "Memory image"} onError={() => setImageError(true)} className="max-h-48 w-full rounded-lg bg-[#0B1220] object-contain" />}
        {crop ? <>{textField("Region labels · one per line", "labels", true)}<label className="block text-[10px] text-[#9AAFCB]">Parent region<select value={draft.parent_id} onChange={(e) => setDraft({ ...draft, parent_id: e.target.value })} className={input}><option value={image.root_id}>Original image</option>{image.crops.filter((c) => c.id !== crop.id).map((c) => <option key={c.id} value={c.id}>{c.labels.join(", ") || c.id}</option>)}</select></label></> : textField("Caption", "caption", true)}
      </>}
    </fieldset>
    {error && <p role="alert" className="text-[11px] leading-relaxed text-red-200">{error}</p>}
    <div className="flex gap-2"><button type="button" disabled={!dirty || saving || disabled || (!!episode && !draft.members.length)} onClick={save} className="flex-1 rounded-lg bg-[#8EB5EF] px-3 py-2 text-[12px] font-semibold text-[#10203A] disabled:opacity-35">{saving ? "Saving…" : "Save revision"}</button>
      <button type="button" disabled={!dirty || saving} onClick={() => { setDraft(base); setError(""); }} className="rounded-lg border border-[#425B7E] px-3 py-2 text-[11px] text-[#ADBFDA] disabled:opacity-35">Discard</button></div>
    {dirty && <p className="text-[10px] leading-relaxed text-[#8198B9]">Unsaved changes. Save or discard before switching records.</p>}
    {!!sourceIds.length && <div className="border-t border-[#2A3A51] pt-3"><div className="mb-2 text-[10px] text-[#8FA5C3]">Provenance Conversation</div><div className="flex flex-wrap gap-1">{Array.from(new Set(sourceIds)).map((id) => <button key={id} type="button" onClick={async () => { try { setSource(await memoryGet("record", { memory_id: snapshot.memory.id, kind: "turn", id })); } catch (e) { setError(e instanceof Error ? e.message : "Source unavailable"); } }} className="max-w-full truncate rounded border border-[#344B69] px-2 py-1 text-[10px] text-[#A4BFDF]">{id}</button>)}</div>
      {source && <div className="mt-3 space-y-2 break-words rounded-lg bg-[#101827] p-3 text-[11px] leading-relaxed text-[#B8CAE2]"><div className="text-[9px] text-[#7E98BA]">{source.date}</div><p><b>User: </b>{source.user}</p><p><b>Assistant: </b>{source.assistant}</p></div>}</div>}
  </section>;
}
