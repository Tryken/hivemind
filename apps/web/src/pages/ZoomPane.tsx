import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';

interface View {
  scale: number;
  x: number;
  y: number;
}

const MAX_ZOOM = 6;
const DOUBLE_TAP_MS = 300;
const ZOOM_IN = 2;

/**
 * HIVE-165: pinch/pan/double-tap viewer for a fixed-size content (the draft). Only this pane zooms,
 * never the page (`touch-action: none`). `scale` 1 = fitted to the pane width ("ganz sichtbar").
 */
export function ZoomPane({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ w: 390, h: 600 });
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; view: View; cx: number; cy: number } | null>(null);
  const lastTap = useRef(0);
  const moved = useRef(false);

  const fit = boxSize.w / width;

  const clamp = useCallback(
    (v: View): View => {
      const scale = Math.min(MAX_ZOOM, Math.max(1, v.scale));
      const cw = width * fit * scale;
      const ch = height * fit * scale;
      const x = cw <= boxSize.w ? (boxSize.w - cw) / 2 : Math.min(0, Math.max(boxSize.w - cw, v.x));
      const y = ch <= boxSize.h ? 0 : Math.min(0, Math.max(boxSize.h - ch, v.y));
      return { scale, x, y };
    },
    [boxSize, fit, width, height],
  );

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setBoxSize({ w: el.clientWidth || 390, h: el.clientHeight || 600 });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => setView((v) => clamp(v)), [clamp]);

  const dist = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const onDown = (e: PointerEvent) => {
    box.current?.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      pinch.current = { dist: dist(), view, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
    }
  };

  const onMove = (e: PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const p = pinch.current;
      const rect = box.current?.getBoundingClientRect();
      const ox = p.cx - (rect?.left ?? 0);
      const oy = p.cy - (rect?.top ?? 0);
      const scale = Math.min(MAX_ZOOM, Math.max(1, p.view.scale * (dist() / (p.dist || 1))));
      const k = scale / p.view.scale;
      moved.current = true;
      setView(clamp({ scale, x: ox - (ox - p.view.x) * k, y: oy - (oy - p.view.y) * k }));
    } else if (pointers.current.size === 1) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 0) moved.current = true;
      setView((v) => (v.scale > 1 ? clamp({ ...v, x: v.x + dx, y: v.y + dy }) : v));
    }
  };

  const onUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = null;
    if (pointers.current.size > 0 || moved.current) return;
    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      const rect = box.current?.getBoundingClientRect();
      const ox = e.clientX - (rect?.left ?? 0);
      const oy = e.clientY - (rect?.top ?? 0);
      setView((v) => {
        if (v.scale > 1) return clamp({ scale: 1, x: 0, y: 0 });
        return clamp({ scale: ZOOM_IN, x: ox - ox * ZOOM_IN, y: oy - oy * ZOOM_IN });
      });
    } else lastTap.current = now;
  };

  return (
    <div
      ref={box}
      data-testid="zoom-pane"
      className="relative min-h-0 flex-1 overflow-hidden bg-surface-sunken"
      style={{ touchAction: 'none' }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <div
        data-testid="zoom-content"
        className="absolute left-0 top-0 origin-top-left motion-safe:transition-transform motion-safe:duration-fast"
        style={{
          width,
          height,
          transform: `translate(${view.x}px, ${view.y}px) scale(${fit * view.scale})`,
          // Direct manipulation must not lag behind the fingers.
          transitionProperty: pointers.current.size > 0 ? 'none' : undefined,
        }}
      >
        {children}
      </div>
    </div>
  );
}
