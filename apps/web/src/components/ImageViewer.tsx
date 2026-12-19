import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { attachmentUrl, type Attachment } from '@ab/shared';
import { Button } from '../ui/components';

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 8;
const STEP = 1.25;
const SWIPE_MIN = 96; // px; large enough to not clash with the browser back gesture
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

type Pt = { x: number; y: number };

/** HIVE-191: full-window image viewer (portal on body). Zoom 100-800 % by wheel, buttons and pinch; drag pans when zoomed. */
export function Lightbox({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: Attachment[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Pt>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const pointers = useRef(new Map<number, Pt>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const moved = useRef(false);
  const swipe = useRef<Pt | null>(null);

  const reset = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);
  const applyZoom = useCallback((next: number) => {
    const z = clampZoom(next);
    setZoom(z);
    if (z === 1) setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => previous?.focus?.();
  }, []);

  // zoom resets when paging
  useEffect(reset, [index, reset]);

  const hasCurrent = Boolean(images[index]);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      applyZoom(zoomRef.current * (e.deltaY < 0 ? STEP : 1 / STEP));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyZoom, hasCurrent]);

  const current = images[index];
  if (!current) return null;

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowRight' && index < images.length - 1) onIndex(index + 1);
    else if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
    else if (e.key === '+' || e.key === '=') applyZoom(zoom * STEP);
    else if (e.key === '-') applyZoom(zoom / STEP);
    else if (e.key === '0') reset();
    else if (e.key === 'Tab') {
      const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const dist = () => {
    const [a, b] = Array.from(pointers.current.values());
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    swipe.current = pointers.current.size === 1 ? { x: e.clientX, y: e.clientY } : null;
    if (pointers.current.size === 2) pinch.current = { dist: dist(), zoom };
    if (zoom > 1 || pointers.current.size === 2) setDragging(true);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current && pinch.current.dist > 0) {
      moved.current = true;
      applyZoom(pinch.current.zoom * (dist() / pinch.current.dist));
    } else if (pointers.current.size === 1 && zoom > 1) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (dx || dy) moved.current = true;
      setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (e.type === 'pointerup' && start && pointers.current.size === 1 && zoomRef.current === 1 && e.pointerType !== 'mouse') {
      const dy = e.clientY - start.y;
      if (dy > SWIPE_MIN && dy > Math.abs(e.clientX - start.x) * 2) {
        pointers.current.clear();
        onClose();
        return;
      }
    }
    pointers.current.delete(e.pointerId);
    pinch.current = null;
    if (pointers.current.size === 0) setDragging(false);
  };
  const onBackdrop = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && !moved.current) onClose();
  };

  const btn = 'min-h-11 min-w-11 shrink-0 whitespace-nowrap sm:min-h-0 sm:min-w-0';
  const icon = (d: string) => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={`Bildansicht: ${current.fileName}`}
      onKeyDown={onKey}
      className="fixed inset-0 z-[100] flex flex-col bg-black/85"
    >
      <div className="relative z-10 flex min-h-14 flex-nowrap items-center justify-between gap-2 px-3 py-2 sm:gap-3 sm:px-4">
        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" className={btn} aria-label="Zurück" disabled={index === 0} onClick={() => onIndex(index - 1)}>
            {icon('M15 18l-6-6 6-6')}
          </Button>
          <span className="small min-w-12 text-center text-white" aria-label={`Bild ${index + 1} von ${images.length}`}>
            {index + 1} / {images.length}
          </span>
          <Button size="sm" className={btn} aria-label="Weiter" disabled={index === images.length - 1} onClick={() => onIndex(index + 1)}>
            {icon('M9 18l6-6-6-6')}
          </Button>
        </div>
        <span className="small hidden min-w-0 flex-1 truncate text-white sm:block">{current.fileName}</span>
        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden items-center gap-2 sm:flex">
            <Button size="sm" className={btn} aria-label="Verkleinern" disabled={zoom <= ZOOM_MIN} onClick={() => applyZoom(zoom / STEP)}>
              −
            </Button>
            <span className="small w-12 text-center text-white" data-testid="viewer-zoom">
              {Math.round(zoom * 100)} %
            </span>
            <Button size="sm" className={btn} aria-label="Vergrößern" disabled={zoom >= ZOOM_MAX} onClick={() => applyZoom(zoom * STEP)}>
              +
            </Button>
            <Button size="sm" className={btn} onClick={reset}>
              Zurücksetzen
            </Button>
          </div>
          <Button size="sm" variant="primary" className={btn} aria-label="Schließen" onClick={onClose}>
            {icon('M6 6l12 12M18 6L6 18')}
          </Button>
        </div>
      </div>
      <div
        ref={stageRef}
        data-testid="viewer-stage"
        onClick={onBackdrop}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{ touchAction: 'none', cursor: zoom > 1 ? (dragging ? 'grabbing' : 'grab') : 'default' }}
        className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4"
      >
        <img
          src={attachmentUrl(current)}
          alt={current.fileName}
          data-testid="viewer-image"
          draggable={false}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center',
            willChange: 'transform',
          }}
          className={`${dragging ? '' : 'motion-safe:transition-transform motion-safe:duration-150 '}max-h-full max-w-full select-none rounded-md object-contain`}
        />
      </div>
    </div>,
    document.body,
  );
}
