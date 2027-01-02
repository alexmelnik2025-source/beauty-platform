import { useRef, useState, type ReactNode } from 'react';
import { calendarErrorText, useI18n } from '@/lib/i18n';
import { minutesToClock } from '@/lib/time';
import styles from './calendar-tools.module.css';
import { useClock } from '../Session';

export function ResizableItem({
  start,
  end,
  startLabel,
  endLabel: endText,
  normalizeEnd,
  minEnd,
  maxEnd,
  top,
  hourPx,
  step,
  enabled,
  name,
  save,
  refresh,
  children,
}: {
  start: number;
  end: number;
  startLabel?: string;
  normalizeEnd?: (minute: number) => number;
  endLabel?: (minute: number) => string;
  minEnd: number;
  maxEnd: number;
  top: number;
  hourPx: number;
  step: number;
  enabled: boolean;
  name: string;
  save: (end: number) => Promise<void>;
  refresh: () => Promise<void>;
  children: (end: number, height: number) => ReactNode;
}) {
  const { t } = useI18n();
  const clock = useClock();
  const endLabel = endText ?? ((minute: number) => clock(minutesToClock(minute)));
  const [preview, setPreview] = useState<number | null>(null);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const press = useRef<{
    id: number;
    y: number;
    end: number;
    commit: (minute: number) => Promise<void>;
  } | null>(null);
  const shown = preview ?? end;
  const height = ((shown - start) * hourPx) / 60;
  const snap = (minute: number) => {
    const next = Math.min(maxEnd, Math.max(minEnd, Math.round(minute / step) * step));
    const valid = normalizeEnd?.(next) ?? next;
    return valid < minEnd || valid > maxEnd ? end : valid;
  };
  async function commit(next: number) {
    if (pending.current) return;
    if (next === end) {
      setPreview(null);
      return;
    }
    pending.current = true;
    setError('');
    setPreview(next);
    try {
      await save(next);
    } catch (err) {
      setError(calendarErrorText(t, err));
      setPreview(null);
    } finally {
      await refresh();
      pending.current = false;
      setPreview(null);
    }
  }
  return (
    <>
      {children(shown, height)}
      {enabled && (
        <div
          role="slider"
          tabIndex={0}
          aria-label={t.reservation.resize + ' · ' + name}
          aria-orientation="vertical"
          aria-valuemin={minEnd}
          aria-valuemax={Math.max(end, maxEnd)}
          aria-valuenow={shown}
          aria-valuetext={endLabel(shown)}
          className={styles.handle}
          style={{ top: top + height }}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary || pending.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            // Keep the version seen at pointer-down even if polling updates the visit.
            press.current = { id: e.pointerId, y: e.clientY, end, commit };
            setError('');
          }}
          onPointerMove={(e) => {
            const p = press.current;
            if (p?.id === e.pointerId) setPreview(snap(p.end + ((e.clientY - p.y) * 60) / hourPx));
          }}
          onPointerUp={(e) => {
            const p = press.current;
            if (p?.id !== e.pointerId) return;
            press.current = null;
            void p.commit(
              e.clientY === p.y ? p.end : snap(p.end + ((e.clientY - p.y) * 60) / hourPx),
            );
          }}
          onLostPointerCapture={() => {
            if (press.current) {
              press.current = null;
              setPreview(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              void commit(snap(end + (e.key === 'ArrowDown' ? step : -step)));
            }
          }}
        />
      )}
      {preview !== null && (
        <output className={styles.feedback} style={{ top: top + height }}>
          {startLabel ?? clock(minutesToClock(start))}–{endLabel(shown)}
        </output>
      )}
      {error && (
        <div role="alert" className={styles.feedback} style={{ top: top + height }}>
          {error}
          <button type="button" aria-label={t.common.close} onClick={() => setError('')}>
            ×
          </button>
        </div>
      )}
    </>
  );
}
