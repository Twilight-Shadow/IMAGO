"use client";

import { Fragment, useState } from "react";
import { ChatMessage, type ChatImage } from "@/lib/mock";
import { ImageLightbox, type PreviewImage } from "./ImageLightbox";

type ImageLinks = {
  pattern: RegExp;
  byForm: Map<string, ChatImage>;
  numbers: Map<string, number>;
  matched: Set<string>;
};

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Blue inline "Image #N" mentions for the remembered images a reply cites, numbered in order of appearance. */
function imageLinks(text: string, images: ChatImage[]): ImageLinks | null {
  if (!images.length) return null;
  const tails = new Map<string, number>();
  for (const image of images) {
    const tail = image.id.includes(":") ? image.id.slice(image.id.lastIndexOf(":") + 1) : null;
    if (tail) tails.set(tail.toLowerCase(), (tails.get(tail.toLowerCase()) ?? 0) + 1);
  }
  const byForm = new Map<string, ChatImage>();
  for (const image of images) {
    byForm.set(image.id.toLowerCase(), image);
    const tail = image.id.includes(":") ? image.id.slice(image.id.lastIndexOf(":") + 1) : null;
    // The Reader may drop a session prefix when only one shown image has that suffix.
    if (tail && tails.get(tail.toLowerCase()) === 1) byForm.set(tail.toLowerCase(), image);
  }
  if (!byForm.size) return null;
  const pattern = new RegExp(
    `(?<![\\w:])(${[...byForm.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})(?!\\w)`,
    "gi",
  );
  const numbers = new Map<string, number>();
  const matched = new Set<string>();
  let next = 1;
  for (const match of text.matchAll(pattern)) {
    const image = byForm.get(match[1].toLowerCase());
    if (!image) continue;
    matched.add(image.id);
    if (!numbers.has(image.id)) numbers.set(image.id, next++);
  }
  for (const image of images) if (!numbers.has(image.id)) numbers.set(image.id, next++);
  return { pattern, byForm, numbers, matched };
}

function ImageMention({ image, number, onOpen }: { image: ChatImage; number: number; onOpen: (image: PreviewImage) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen({ src: image.src, caption: `Image #${number}` })}
      aria-label={`View Image #${number}`}
      className="rounded px-0.5 font-medium text-[#2563EB] underline-offset-2 hover:bg-blue-50 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60"
    >
      Image #{number}
    </button>
  );
}

function renderInline(text: string, links: ImageLinks | null, onOpen: (image: PreviewImage) => void): React.ReactNode {
  if (!links) return text;
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(links.pattern)) {
    const image = links.byForm.get(match[1].toLowerCase());
    const number = image ? links.numbers.get(image.id) : undefined;
    if (!image || !number || match.index == null) continue;
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(<ImageMention key={`${image.id}-${match.index}`} image={image} number={number} onOpen={onOpen} />);
    last = match.index + match[0].length;
  }
  if (!parts.length) return text;
  parts.push(text.slice(last));
  return parts;
}

/** Basic Markdown of a reply: paragraphs, bullet/numbered lists, headings and **bold**. React elements only; no HTML is interpreted. */
function inline(text: string, links: ImageLinks | null, onOpen: (image: PreviewImage) => void) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => part.length > 4 && part.startsWith("**") && part.endsWith("**")
    ? <strong key={i} className="font-semibold">{renderInline(part.slice(2, -2), links, onOpen)}</strong>
    : <Fragment key={i}>{renderInline(part, links, onOpen)}</Fragment>);
}

function Rich({ text, links, onOpen }: { text: string; links: ImageLinks | null; onOpen: (image: PreviewImage) => void }) {
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((item, i) => <li key={i}>{inline(item, links, onOpen)}</li>);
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
    if (heading) blocks.push(<p key={blocks.length} className="font-semibold">{inline(heading[1], links, onOpen)}</p>);
    else if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line, links, onOpen)}</p>);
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
          <button type="button" aria-label={`View image ${image.name}`} onClick={() => onOpen({ src: image.src, caption: image.name })} className="block w-full overflow-hidden rounded-lg border border-paper-line bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image.src} alt={image.name} loading="lazy" onError={() => setFailed((old) => new Set(old).add(image.id))} className="h-28 w-full object-cover" />
          </button>
          <figcaption className="truncate font-mono text-[10px] text-[#71717A]" title={image.name}>{image.name}</figcaption>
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
  agentName = "Mira", inlineImageIds = false,
}: {
  message: ChatMessage;
  streamedText?: string;
  onHoverEvidence: (id: string | null) => void;
  onInspectEvidence?: (id: string) => void;
  agentName?: string;
  /** Replace image IDs in the reply text with blue Image #N links (MIRA only) */
  inlineImageIds?: boolean;
}) {
  const [preview, setPreview] = useState<PreviewImage | null>(null);
  if (message.role === "user") {
    return (
      <div className="msg-enter flex flex-col items-end">
        <div className="flex w-full min-w-0 items-end justify-end gap-2.5">
          <div className="min-w-0 max-w-[76%]">
            <div className="[overflow-wrap:anywhere] rounded-2xl rounded-br-md bg-white px-4 py-2.5 text-[14px] leading-relaxed text-[#1F2023] shadow-sm">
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
        {message.time && <div className="mt-1 pr-10 font-mono text-[10px] text-[#71717A]">{message.time}</div>}
        {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
      </div>
    );
  }

  const text = message.streaming ? streamedText ?? "" : message.text;
  const links = inlineImageIds && !message.streaming ? imageLinks(text, message.images ?? []) : null;
  const unmatched = links ? (message.images ?? []).filter((image) => !links.matched.has(image.id)) : [];
  return (
    <div className="msg-enter flex flex-col items-start">
      <div className="flex w-full min-w-0 items-start gap-2.5">
        <AgentAvatar initial={agentName.slice(0, 1)} />
        <div className="min-w-0 max-w-[76%]">
          <div className="[overflow-wrap:anywhere] rounded-2xl rounded-bl-md border border-paper-line bg-paper-card px-4 py-2.5 text-[14px] leading-relaxed text-[#23262E] shadow-[0_1px_2px_rgba(20,24,38,0.06)]">
            {message.streaming ? text : <Rich text={text} links={links} onOpen={setPreview} />}
            {message.streaming && <span className="stream-caret" aria-hidden />}
            {!message.streaming && links && unmatched.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {unmatched.map((image) => {
                  const number = links.numbers.get(image.id);
                  return number ? <ImageMention key={image.id} image={image} number={number} onOpen={setPreview} /> : null;
                })}
              </div>
            )}
            {!message.streaming && !inlineImageIds && !!message.images?.length && <AnswerImages images={message.images} onOpen={setPreview} />}
            {!message.streaming && message.detail && <p className="mt-2 whitespace-pre-line border-t border-paper-line pt-2 text-[12px] leading-relaxed text-[#6B6F7A]">{message.detail}</p>}
            {!message.streaming && message.evidenceIds && message.evidenceIds.length > 0 && (
              <EvidenceChips ids={message.evidenceIds} onHover={onHoverEvidence} onInspect={onInspectEvidence} />
            )}
          </div>
        </div>
      </div>
      <div className="mt-1 pl-10 font-mono text-[10px] text-[#71717A]">{agentName} · {message.time}</div>
      {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
