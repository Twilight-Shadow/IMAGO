"use client";

import { useState } from "react";
import { ChatMessage, type ChatImage } from "@/lib/mock";
import { ImageLightbox, type PreviewImage } from "./ImageLightbox";

/** Basic Markdown of a reply: paragraphs, bullet/numbered lists, headings and **bold**. React elements only; no HTML is interpreted. */
function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => part.length > 4 && part.startsWith("**") && part.endsWith("**") ? <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong> : part);
}

function Rich({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((item, i) => <li key={i}>{inline(item)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length} className="list-decimal space-y-1 pl-5">{items}</ol> : <ul key={blocks.length} className="list-disc space-y-1 pl-5">{items}</ul>);
    list = null;
  };
  for (const line of text.split("\n")) {
    const item = line.match(/^\s*([-*•]|\d+[.)])\s+(.*)$/);
    if (item) {
      const ordered = /\d/.test(item[1]);
      if (list && list.ordered !== ordered) flush();
      list = list ?? { ordered, items: [] };
      list.items.push(item[2]);
      continue;
    }
    flush();
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
    if (heading) blocks.push(<p key={blocks.length} className="font-semibold">{inline(heading[1])}</p>);
    else if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="space-y-2">{blocks}</div>;
}

function AgentAvatar({ initial }: { initial: string }) {
  return (
    <span
      className="flex h-8 w-8 shrink-0 select-none items-center justify-center rounded-full bg-[#F0F0F0] text-[13px] font-semibold text-[#0D0D0D]"
      aria-hidden
    >
      {initial}
    </span>
  );
}

function UserAvatar() {
  return (
    <span
      className="flex h-8 w-8 shrink-0 select-none items-center justify-center rounded-full bg-[#B4B4B4] text-white"
      aria-hidden
    >
      <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4">
        <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-3.33 0-8 1.67-8 5v1h16v-1c0-3.33-4.67-5-8-5Z" />
      </svg>
    </span>
  );
}

/** Remembered images a reply names by ID, attached under its text; an image the memory cannot serve is left out. */
function AnswerImages({ images, onOpen }: { images: ChatImage[]; onOpen: (image: PreviewImage) => void }) {
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const shown = images.filter((image) => !failed.has(image.id));
  if (!shown.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {shown.map((image) => (
        <figure key={image.id} className="w-28 space-y-1">
          <button type="button" aria-label={`View image ${image.name}`} onClick={() => onOpen({ src: image.src, caption: image.name })} className="block w-full overflow-hidden rounded-lg border border-paper-line bg-[#EFEDE8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image.src} alt={image.name} loading="lazy" onError={() => setFailed((old) => new Set(old).add(image.id))} className="h-28 w-full object-cover" />
          </button>
          <figcaption className="truncate font-mono text-[10px] text-[#838174]" title={image.name}>{image.name}</figcaption>
        </figure>
      ))}
    </div>
  );
}

function EvidenceChips({
  ids,
  onHover, onInspect,
}: {
  onInspect?: (id: string) => void;
  ids: string[];
  onHover: (id: string | null) => void;
}) {
  return (
    <span className="mt-2 inline-flex flex-wrap gap-1.5">
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          className="rounded-full border border-signal-deep/50 bg-signal/10 px-2 py-0.5 font-mono text-[10px] text-signal-deep transition-colors hover:bg-signal/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/70"
          onMouseEnter={() => onHover(id)}
          onMouseLeave={() => onHover(null)}
          onFocus={() => onHover(id)}
          onBlur={() => onHover(null)}
          onClick={() => {
            onInspect?.(id);
            onHover(id);
            requestAnimationFrame(() => requestAnimationFrame(() => {
              const card = Array.from(document.querySelectorAll(`#${CSS.escape(`ev-${id}`)}`)).find((element) => element.getClientRects().length > 0);
              card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
            }));
          }}
          title="Inspect evidence"
        >
          {id}
        </button>
      ))}
    </span>
  );
}

export function MessageBubble({
  message,
  streamedText,
  onHoverEvidence, onInspectEvidence,
  agentName = "Mira",
}: {
  message: ChatMessage;
  streamedText?: string;
  onHoverEvidence: (id: string | null) => void;
  onInspectEvidence?: (id: string) => void;
  agentName?: string;
}) {
  const [preview, setPreview] = useState<PreviewImage | null>(null);
  if (message.role === "user") {
    return (
      <div className="msg-enter flex flex-col items-end">
        <div className="flex w-full min-w-0 items-end justify-end gap-2.5">
          <div className="min-w-0 max-w-[76%]">
            <div className="[overflow-wrap:anywhere] rounded-2xl rounded-br-md bg-[#F4F4F4] px-4 py-2.5 text-[14px] leading-relaxed text-[#1F2023] shadow-sm">
              {!!message.images?.length && <div className={`grid gap-2 ${message.images.length > 1 ? "grid-cols-2" : "grid-cols-1"} ${message.text ? "mb-3" : ""}`}>
                {message.images.map((image) => <button key={image.id} type="button" aria-label={`View uploaded image ${image.name}`} onClick={() => setPreview({ src: image.src, caption: image.name })} className="overflow-hidden rounded-lg bg-black/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image.src} alt={image.name} className="max-h-64 w-full min-w-32 max-w-sm object-contain" />
                </button>)}
              </div>}
              {message.text}
            </div>
          </div>
          <UserAvatar />
        </div>
        {message.time && <div className="mt-1 pr-10 font-mono text-[10px] text-[#838174]">{message.time}</div>}
        {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
      </div>
    );
  }

  const text = message.streaming ? streamedText ?? "" : message.text;
  return (
    <div className="msg-enter flex flex-col items-start">
      <div className="flex w-full min-w-0 items-start gap-2.5">
        <AgentAvatar initial={agentName.slice(0, 1)} />
        <div className="min-w-0 max-w-[76%]">
          <div className="[overflow-wrap:anywhere] rounded-2xl rounded-bl-md border border-paper-line bg-paper-card px-4 py-2.5 text-[14px] leading-relaxed text-[#23262E] shadow-[0_1px_2px_rgba(20,24,38,0.06)]">
            {message.streaming ? text : <Rich text={text} />}
            {message.streaming && <span className="stream-caret" aria-hidden />}
            {!message.streaming && !!message.images?.length && <AnswerImages images={message.images} onOpen={setPreview} />}
            {!message.streaming && message.detail && <p className="mt-2 whitespace-pre-line border-t border-paper-line pt-2 text-[12px] leading-relaxed text-[#6B6F7A]">{message.detail}</p>}
            {!message.streaming && message.evidenceIds && message.evidenceIds.length > 0 && (
              <EvidenceChips ids={message.evidenceIds} onHover={onHoverEvidence} onInspect={onInspectEvidence} />
            )}
          </div>
        </div>
      </div>
      <div className="mt-1 pl-10 font-mono text-[10px] text-[#838174]">{agentName} · {message.time}</div>
      {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
