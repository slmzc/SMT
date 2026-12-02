"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { T } from "@/components/t";

export interface View { x: number; y: number; k: number }
const HOME: View = { x: 0, y: 0, k: 1 };

/**
 * Zoom, pan and fullscreen for an SVG drawing. Drag the background to move, buttons (or ctrl/⌘ + wheel) to zoom.
 * A plain wheel is left alone so the page still scrolls.
 */
export function usePanZoom(width: number, height: number) {
  const svg = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(HOME);
  const drag = useRef<{ px: number; py: number; view: View } | null>(null);

  /** Pointer position in drawing coordinates. */
  const toDrawing = useCallback((clientX: number, clientY: number) => {
    const m = svg.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: (p.x - view.x) / view.k, y: (p.y - view.y) / view.k };
  }, [view]);

  const zoom = useCallback((factor: number, cx = width / 2, cy = height / 2) => {
    setView((v) => {
      const k = Math.min(5, Math.max(0.5, v.k * factor));
      return { k, x: cx - ((cx - v.x) / v.k) * k, y: cy - ((cy - v.y) / v.k) * k };
    });
  }, [width, height]);

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const m = el.getScreenCTM();
      if (!m) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, p.x, p.y);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoom]);

  const background = {
    onPointerDown: (e: ReactPointerEvent<SVGElement>) => {
      // Touch keeps scrolling the page; mouse and pen drag the drawing.
      if (e.pointerType === "touch") return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { px: e.clientX, py: e.clientY, view };
    },
    onPointerMove: (e: ReactPointerEvent<SVGElement>) => {
      const d = drag.current, m = svg.current?.getScreenCTM();
      if (!d || !m) return;
      setView({ k: d.view.k, x: d.view.x + (e.clientX - d.px) / m.a, y: d.view.y + (e.clientY - d.py) / m.d });
    },
    onPointerUp: () => { drag.current = null; },
    onPointerCancel: () => { drag.current = null; },
  };

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.current?.requestFullscreen?.();
  };

  return { svg, box, view, toDrawing, background, zoom, reset: () => setView(HOME), fullscreen, transform: `translate(${view.x} ${view.y}) scale(${view.k})` };
}

export function ZoomButtons({ zoom, reset, fullscreen, children }: { zoom: (f: number) => void; reset: () => void; fullscreen: () => void; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <button type="button" className="btn" onClick={() => zoom(1.25)} aria-label="Zoom in">＋</button>
      <button type="button" className="btn" onClick={() => zoom(1 / 1.25)} aria-label="Zoom out">－</button>
      <button type="button" className="btn" onClick={reset}><T s={"Reset"} /></button>
      <button type="button" className="btn" onClick={fullscreen}><T s={"Full screen"} /></button>
      {children}
    </div>
  );
}
