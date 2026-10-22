"use client";

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export type PreviewImage = { src: string; caption: string };
export function ImageLightbox({ image, onClose }: { image: PreviewImage; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return createPortal(<dialog ref={dialog} aria-label="Image preview" onCancel={(e) => { e.preventDefault(); onClose(); }} className="m-auto max-h-[92vh] w-[min(1100px,92vw)] max-w-none overflow-hidden rounded-2xl border border-[#D3D5D7] bg-[#F2F3F4] p-0 text-[#111C31] backdrop:bg-black/85">
    <header className="flex items-center justify-between gap-6 border-b border-[#DADBDD] px-5 py-3"><p className="min-w-0 break-words text-[13px]">{image.caption}</p><button type="button" onClick={onClose} className="shrink-0 rounded-lg border border-[#D3D5D7] px-3 py-1.5 text-[12px] hover:bg-[#E4E5E7]">Close image</button></header>
    {/* Blob uploads and local evidence fixtures do not use the image optimizer. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={image.src} alt={image.caption} className="max-h-[78vh] w-full bg-[#F5F6F7] object-contain" />
  </dialog>, document.body);
}
