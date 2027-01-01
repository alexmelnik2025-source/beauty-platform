import { useEffect, useLayoutEffect, useRef } from 'react';
import { useI18n } from '@/lib/i18n';
import { minutesToClock } from '@/lib/time';
import styles from './calendar-tools.module.css';
import { isTwelveHour } from '@/lib/us';
import { useSalonTag, useClock } from '../Session';

const hours = Array.from({ length: 24 }, (_, i) => i);

function Wheel({
  label,
  values,
  value,
  onChange,
  text = (n) => String(n).padStart(2, '0'),
}: {
  label: string;
  values: number[];
  value: number;
  onChange: (value: number) => void;
  text?: (value: number) => string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const userScroll = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const align = () => {
      userScroll.current = false;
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
      // Aligning the other wheels after a start change also fires scrollend.
      // Only a gesture on this wheel may write a new value back to the form.
      if (!userScroll.current || !el.clientHeight) return;
      userScroll.current = false;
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
      onPointerDown={() => {
        userScroll.current = true;
      }}
      onWheel={() => {
        userScroll.current = true;
      }}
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
        <div
          key={n}
          role="option"
          aria-selected={value === n}
          onClick={() => {
            userScroll.current = false;
            if (n !== value) onChange(n);
          }}
        >
          {text(n)}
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
  const clock = useClock();
  /** "3 PM" on the wheel of hours in the USA. */
  const american = isTwelveHour(useSalonTag());
  const hourText = american
    ? (h: number) => clock(minutesToClock(h * 60)).replace(':00', '')
    : undefined;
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
              {clock(minutesToClock(n))}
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
          text={hourText}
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
