import { useEffect, useLayoutEffect, useRef } from 'react';
import { useI18n } from '@/lib/i18n';
import { minutesToClock } from '@/lib/time';
import styles from './calendar-tools.module.css';

const hours = Array.from({ length: 24 }, (_, i) => i);

function Wheel({
  label,
  values,
  value,
  onChange,
}: {
  label: string;
  values: number[];
  value: number;
  onChange: (value: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const align = () => {
      el.scrollTop = values.indexOf(value) * (el.clientHeight / 3);
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, values]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const settle = () => {
      if (!el.clientHeight) return;
      const next = values[Math.round(el.scrollTop / (el.clientHeight / 3))];
      if (next !== undefined && next !== value) onChange(next);
    };
    el.addEventListener('scrollend', settle);
    return () => el.removeEventListener('scrollend', settle);
  }, [value, values, onChange]);
  return (
    <div
      ref={ref}
      className={styles.wheel}
      role="listbox"
      aria-label={label}
      tabIndex={0}
      onKeyDown={(e) => {
        const delta = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        if (delta) {
          e.preventDefault();
          onChange(
            values[Math.max(0, Math.min(values.length - 1, values.indexOf(value) + delta))]!,
          );
        }
      }}
    >
      {values.map((n) => (
        <div key={n} role="option" aria-selected={value === n} onClick={() => onChange(n)}>
          {String(n).padStart(2, '0')}
        </div>
      ))}
    </div>
  );
}

export function ReservationTime({
  label,
  minute,
  step,
  change,
  invalid,
}: {
  label: string;
  minute: number;
  step: number;
  change: (minute: number) => void;
  invalid?: boolean;
}) {
  const { t } = useI18n();
  const values = Array.from({ length: Math.ceil(1440 / step) }, (_, i) => i * step);
  // Keep the original value selectable when the salon has since changed its step.
  if (!values.includes(minute)) values.push(minute);
  const minutes = Array.from(new Set(values.map((n) => n % 60))).sort((a, b) => a - b);
  return (
    <div>
      <select
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? 'reservation-range-error' : undefined}
        className={styles.clockList}
        value={minute}
        onChange={(e) => change(Number(e.target.value))}
      >
        {values
          .sort((a, b) => a - b)
          .map((n) => (
            <option key={n} value={n}>
              {minutesToClock(n)}
            </option>
          ))}
      </select>
      <div
        className={styles.wheels}
        role="group"
        aria-label={label}
        aria-describedby={invalid ? 'reservation-range-error' : undefined}
      >
        <Wheel
          label={t.reservation.hours}
          values={hours}
          value={Math.floor(minute / 60)}
          onChange={(h) => change(h * 60 + (minute % 60))}
        />
        <span aria-hidden="true">:</span>
        <Wheel
          label={t.reservation.minutes}
          values={minutes}
          value={minute % 60}
          onChange={(m) => change(Math.floor(minute / 60) * 60 + m)}
        />
      </div>
    </div>
  );
}
