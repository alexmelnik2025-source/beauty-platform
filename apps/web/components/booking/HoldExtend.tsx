'use client';

import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import type { Hold, HoldExtended } from '@/lib/types';

const ASK_MS = 120_000;
const LESS_MS = 60_000;
const LAST_CALL_MS = 30_000;

/** The answer to holding the same time anew once it was extended 10 times: it stays held. */
export function heldTooLong(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.code === 'SLOT_TAKEN' &&
    Array.isArray(err.details) &&
    err.details.some((detail) => detail?.message === 'HOLD_NOT_EXTENDABLE')
  );
}

/**
 * "2 minutes left. Extend?" (owner 01.01.2027, WCAG 2.2.1): one button that holds the time for
 * 10 more minutes. Nothing is taken from the client: the focus and the typed data stay, and
 * without an answer the hold ends as before. What a screen reader hears is said here: the
 * question once, 30 seconds before the end, and how the button worked out.
 */
export function HoldExtend({
  hold,
  left,
  onExtending,
  onExtended,
  onLost,
}: {
  hold: Hold;
  /** Milliseconds until the hold ends. */
  left: number;
  onExtending: (running: boolean) => void;
  onExtended: (expiresAt: string) => void;
  onLost: (error: ApiError) => void;
}) {
  const { t, locale } = useI18n();
  const b = t.booking;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  /** Extended 10 times, or the visit should have started already. */
  const [over, setOver] = useState(false);
  const [extended, setExtended] = useState(false);
  const strip = useRef<HTMLDivElement>(null);

  // Where the client was: the button must give the focus back.
  const place = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const remember = (target: EventTarget | null) => {
      if (target instanceof HTMLElement && !strip.current?.contains(target)) place.current = target;
    };
    remember(document.activeElement);
    const onFocus = (e: FocusEvent) => remember(e.target);
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, []);
  function giveFocusBack() {
    const now = document.activeElement;
    if (now && now !== document.body && !strip.current?.contains(now)) return;
    const back = place.current;
    const target =
      back?.isConnected && back !== document.body
        ? back
        : document.querySelector<HTMLElement>('[data-step-focus]');
    target?.focus({ preventScroll: true });
  }

  async function extend() {
    if (busy) return;
    setBusy(true);
    setProblem('');
    onExtending(true);
    try {
      const { expiresAt, extensionsLeft } = await api<HoldExtended>(
        `/v1/public/holds/${hold.holdId}/extend`,
        { method: 'POST', auth: false, body: { holdToken: hold.holdToken } },
      );
      setOver(extensionsLeft === 0);
      setExtended(true);
      giveFocusBack();
      onExtended(expiresAt);
    } catch (err) {
      if (err instanceof ApiError && ['HOLD_EXPIRED', 'NOT_FOUND'].includes(err.code)) {
        onLost(err);
        return;
      }
      if (err instanceof ApiError && err.code === 'HOLD_NOT_EXTENDABLE') {
        setOver(true);
        setProblem(b.extendRefused);
        giveFocusBack();
      } else setProblem(errorText(t, err));
    } finally {
      setBusy(false);
      onExtending(false);
    }
  }

  const unit = (count: number, name: 'minute' | 'second') =>
    fill(b.heldFor, {
      time: new Intl.NumberFormat(LOCALE_TAGS[locale], {
        style: 'unit',
        unit: name,
        unitDisplay: 'long',
      }).format(count),
    });
  const ending = left <= ASK_MS;
  const spoken = ending
    ? problem ||
      (left <= LAST_CALL_MS ? unit(30, 'second') : over ? unit(2, 'minute') : b.extendAsk)
    : extended
      ? unit(10, 'minute')
      : '';
  return (
    <>
      <span id="hold-extend-said" className="visually-hidden" role="status">
        {spoken}
      </span>
      {ending && (!over || problem) ? (
        <div className="hold-extend" ref={strip}>
          {/* The same words as the status above, for the eyes. */}
          <span aria-hidden="true">
            {problem || (left <= LESS_MS ? b.extendAskLess : b.extendAsk)}
          </span>
          {over ? null : (
            <button
              type="button"
              className="btn"
              aria-disabled={busy}
              aria-describedby="hold-extend-said"
              // A tap or a click does not take the focus (and the keyboard) from the field.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void extend()}
            >
              {b.extendHold}
            </button>
          )}
        </div>
      ) : null}
    </>
  );
}
