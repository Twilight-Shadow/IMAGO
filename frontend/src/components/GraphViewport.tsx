"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function GraphViewport({ children, width, height, expanded = false, resetKey = "", focus, fit = false, viewHeight = 420 }: {
  children: ReactNode; width: number; height: number; expanded?: boolean; resetKey?: string;
  focus?: { x: number; y: number; width: number; height: number };
  /** Start (and reset) with the whole content centred, scaled down only when it does not fit. */
  fit?: boolean; viewHeight?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState({ x: 20, y: 20, scale: 1 });
  const current = useRef(transform);
  const dragging = useRef<{ pointer: number; x: number; y: number; baseX: number; baseY: number } | null>(null);
  const [isDragging, setDragging] = useState(false);
  current.current = transform;

  const zoom = useCallback((factor: number, x: number, y: number) => {
    setTransform((before) => {
      const scale = Math.max(0.08, Math.min(4, before.scale * factor));
      const ratio = scale / before.scale;
      return { scale, x: x - (x - before.x) * ratio, y: y - (y - before.y) * ratio };
    });
  }, []);

  const home = useCallback(() => {
    const box = host.current?.getBoundingClientRect();
    if (!fit || !box) return { x: 20, y: 20, scale: 1 };
    const scale = Math.max(0.3, Math.min(1, (box.width - 24) / width, (box.height - 24) / height));
    return { scale, x: (box.width - width * scale) / 2, y: Math.max(12, (box.height - height * scale) / 2) };
  }, [fit, width, height]);
  useLayoutEffect(() => { setTransform(home()); }, [resetKey, home]);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      zoom(Math.exp(-event.deltaY * 0.0015), event.clientX - box.left, event.clientY - box.top);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoom]);

  function centerZoom(factor: number) {
    const box = host.current?.getBoundingClientRect();
    if (box) zoom(factor, box.width / 2, box.height / 2);
  }

  function locate() {
    const box = host.current?.getBoundingClientRect();
    if (!focus || !box) return;
    const scale = Math.max(0.08, Math.min(1, (box.width - 100) / Math.max(100, focus.width), (box.height - 120) / Math.max(100, focus.height)));
    setTransform({ scale, x: box.width / 2 - (focus.x + focus.width / 2) * scale, y: box.height / 2 - (focus.y + focus.height / 2) * scale });
  }

  return <div className={`relative overflow-hidden rounded-lg border border-[#28384F] bg-[#111927] ${expanded ? "h-full min-h-0" : ""}`} style={expanded ? undefined : { height: viewHeight }}>
    <div ref={host} aria-label="Memory graph canvas" tabIndex={0} data-small-scale={transform.scale < 0.55}
      className={`absolute inset-0 touch-none select-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#8EB5EF] data-[small-scale=true]:[&_[data-node-label]]:hidden ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
      style={{ backgroundImage: "radial-gradient(#3c4e682e 1px, transparent 1px)", backgroundSize: "20px 20px" }}
      onPointerDown={(event) => {
        if (event.button !== 0 || (event.target as Element).closest('[role="button"], button, input')) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragging.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, baseX: current.current.x, baseY: current.current.y };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const drag = dragging.current;
        if (!drag || drag.pointer !== event.pointerId) return;
        setTransform((old) => ({ ...old, x: drag.baseX + event.clientX - drag.x, y: drag.baseY + event.clientY - drag.y }));
      }}
      onPointerUp={() => { dragging.current = null; setDragging(false); }}
      onPointerCancel={() => { dragging.current = null; setDragging(false); }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "+" || event.key === "=") { event.preventDefault(); centerZoom(1.2); }
        else if (event.key === "-") { event.preventDefault(); centerZoom(1 / 1.2); }
        else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
          event.preventDefault();
          setTransform((old) => ({ ...old, x: old.x + (event.key === "ArrowLeft" ? 50 : event.key === "ArrowRight" ? -50 : 0), y: old.y + (event.key === "ArrowUp" ? 50 : event.key === "ArrowDown" ? -50 : 0) }));
        }
      }}>
      <div data-graph-transform style={{ position: "absolute", width, height, transformOrigin: "0 0", transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})` }}>{children}</div>
    </div>
    <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-lg border border-[#3B4D68] bg-[#0C1422]/95 p-1 shadow-lg">
      <button type="button" aria-label="Zoom out" onClick={() => centerZoom(1 / 1.25)} className="h-7 w-7 rounded text-[#CFDCF0] hover:bg-[#2C3D58]">−</button>
      <span className="w-10 text-center font-mono text-[10px] text-[#96ACCA]">{Math.round(transform.scale * 100)}%</span>
      <button type="button" aria-label="Zoom in" onClick={() => centerZoom(1.25)} className="h-7 w-7 rounded text-[#CFDCF0] hover:bg-[#2C3D58]">+</button>
      <button type="button" onClick={() => setTransform(home())} className="ml-1 border-l border-[#3B4D68] px-2 text-[10px] text-[#9CB5D8]">Reset view</button>
      {focus && <button type="button" onClick={locate} className="border-l border-[#3B4D68] px-2 text-[10px] text-[#B9D4F5]">Locate selection</button>}
    </div>
    <span className="pointer-events-none absolute right-3 top-3 rounded bg-[#0C1422]/80 px-2 py-1 text-[9px] text-[#8FA6C5]">Drag to pan · scroll to zoom</span>
  </div>;
}
