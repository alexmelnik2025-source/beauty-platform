import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { useI18n } from '@/lib/i18n';
import { minutesToClock } from '@/lib/time';
import styles from './calendar-tools.module.css';
import { useClock } from '../Session';

export type Range = { start: number; end: number };
export type FreeAction = 'appointment' | 'block' | 'absence';
interface Selection extends Range {
  x: number;
  y: number;
  ranged: boolean;
}
interface Press {
  id: number;
  x: number;
  y: number;
  anchor: number;
  gap: Range;
  ready: boolean;
  timer?: number;
}

export function FreeTime({
  start,
  end,
  step,
  hourPx,
  busy,
  label,
  actions,
  choose,
}: {
  start: number;
  end: number;
  step: number;
  hourPx: number;
  busy: Range[];
  label: string;
  actions: FreeAction[];
  choose: (action: FreeAction, minute: number, duration?: number) => void;
}) {
  const { t } = useI18n();
  const clock = useClock();
  const slot = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const minuteAt = (y: number) =>
    start + ((y - slot.current!.getBoundingClientRect().top) * 60) / hourPx;
  function gapAt(minute: number) {
    if (busy.some((r) => r.start <= minute && r.end > minute)) return null;
    const min = Math.max(start, ...busy.filter((r) => r.end <= minute).map((r) => r.end));
    const max = Math.min(end, ...busy.filter((r) => r.start > minute).map((r) => r.start));
    const gap = { start: Math.ceil(min / step) * step, end: Math.floor(max / step) * step };
    return gap.start <= minute && minute + step <= gap.end ? gap : null;
  }
  function clearPress() {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  }
  useEffect(() => {
    const button = slot.current;
    const move = (e: TouchEvent) => {
      if (press.current?.ready && e.cancelable) e.preventDefault();
    };
    button?.addEventListener('touchmove', move, { passive: false });
    return () => {
      button?.removeEventListener('touchmove', move);
      clearPress();
    };
  }, []);
  useLayoutEffect(() => {
    if (!open || !menu.current || !selection) return;
    const node = menu.current;
    node.style.left =
      Math.max(8, Math.min(window.innerWidth - node.offsetWidth - 8, selection.x)) + 'px';
    node.style.top =
      Math.max(8, Math.min(window.innerHeight - node.offsetHeight - 8, selection.y + 4)) + 'px';
    node.querySelector('button')?.focus({ preventScroll: true });
    const close = () => {
      setOpen(false);
      setSelection(null);
    };
    const outside = (e: Event) => {
      if (!node.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        slot.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('focusin', outside);
    window.addEventListener('keydown', escape);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('focusin', outside);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open, selection]);
  function range(p: Press, y: number): Selection {
    const moved = p.ready && Math.abs(y - p.y) >= 5;
    const cursor = moved
      ? Math.max(p.gap.start, Math.min(p.gap.end, Math.round(minuteAt(y) / step) * step))
      : p.anchor;
    return {
      start: Math.min(cursor, p.anchor),
      end: cursor === p.anchor ? Math.min(p.gap.end, p.anchor + step) : Math.max(cursor, p.anchor),
      ranged: cursor !== p.anchor,
      x: p.x,
      y,
    };
  }
  function down(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0 || !actions.length) return;
    const anchor = Math.floor(minuteAt(e.clientY) / step) * step;
    const gap = gapAt(anchor);
    if (!gap) return;
    const p: Press = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      anchor,
      gap,
      ready: e.pointerType !== 'touch',
    };
    clearPress();
    press.current = p;
    setOpen(false);
    setHover(null);
    // A tap otherwise synthesizes a mouse focus on the grid after the menu has opened.
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (p.ready) setSelection(range(p, p.y));
    else
      p.timer = window.setTimeout(() => {
        p.ready = true;
        setSelection(range(p, p.y));
      }, 350);
  }
  function cancel() {
    clearPress();
    setSelection(null);
    setHover(null);
  }
  return (
    <>
      <button
        disabled={!actions.length}
        ref={slot}
        type="button"
        className="slot-btn"
        aria-label={label}
        style={{
          top: 0,
          height: ((end - start) * hourPx) / 60,
          userSelect: 'none',
          WebkitTouchCallout: 'none',
        }}
        aria-haspopup="dialog"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={down}
        onPointerCancel={cancel}
        onLostPointerCapture={() => {
          if (press.current) cancel();
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (!p) {
            if (e.pointerType === 'mouse' && !open) {
              const at = Math.floor(minuteAt(e.clientY) / step) * step;
              setHover(gapAt(at) ? at : null);
            }
            return;
          }
          if (p.id !== e.pointerId) return;
          if (!p.ready) {
            if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 7) cancel();
            return;
          }
          setSelection(range(p, e.clientY));
        }}
        onPointerLeave={() => setHover(null)}
        onPointerUp={(e) => {
          const p = press.current;
          if (!p || p.id !== e.pointerId) return;
          const selected = range(p, e.clientY);
          clearPress();
          setSelection(selected);
          setOpen(true);
        }}
        onClick={(e) => {
          if (e.detail !== 0 || !actions.length) return;
          let at = start;
          while (at < end && !gapAt(at)) at += step;
          if (at >= end) return;
          const rect = e.currentTarget.getBoundingClientRect();
          setSelection({
            start: at,
            end: at + step,
            x: rect.left,
            y: Math.max(8, rect.top),
            ranged: false,
          });
          setOpen(true);
        }}
      />
      {hover !== null && !selection && (
        <div
          className="slot-hover"
          aria-hidden="true"
          style={{ top: ((hover - start) * hourPx) / 60, height: (step * hourPx) / 60 }}
        >
          {clock(minutesToClock(hover))}
        </div>
      )}
      {selection && (
        <div
          className={styles.range}
          style={{
            top: ((selection.start - start) * hourPx) / 60,
            height: ((selection.end - selection.start) * hourPx) / 60,
          }}
        >
          {clock(minutesToClock(selection.start))}–{clock(minutesToClock(selection.end))}
        </div>
      )}
      {open && selection && (
        <div
          className={styles.menu}
          role="dialog"
          aria-label={clock(minutesToClock(selection.start))}
          ref={menu}
        >
          {actions.map((action) => (
            <button
              type="button"
              key={action}
              onClick={() => {
                choose(
                  action,
                  selection.start,
                  selection.ranged ? selection.end - selection.start : undefined,
                );
                setOpen(false);
                setSelection(null);
              }}
            >
              {action === 'appointment'
                ? t.calendar.newAppointment
                : action === 'block'
                  ? t.calendar.blockTime
                  : t.reservation.absence}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
