import { useCallback, useRef, useState } from 'react';
import { ApiError, newIdempotencyKey } from './api';

/**
 * One save at a time per form (owner's test 03.11.2026, T4: a second tap on «Zapisz» while
 * the first was still saving created a duplicate service). The ref blocks a second submit
 * even before React has re-rendered the disabled button.
 */
export function useSubmitLock(): { busy: boolean; lock: () => boolean; unlock: () => void } {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const lock = useCallback(() => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    return true;
  }, []);
  const unlock = useCallback(() => {
    locked.current = false;
    setBusy(false);
  }, []);
  return { busy, lock, unlock };
}

/** Keep the same key even after edits: the first save may have succeeded.
 * A key conflict can also mean it is still running, so never report success. */
export function useCalendarRetry() {
  const [key] = useState(newIdempotencyKey);
  const pendingDay = useRef<string | null>(null);
  const [checkDay, setCheckDay] = useState<string | null>(null);
  function failed(error: unknown, day: string) {
    if (error instanceof ApiError && error.code === 'IDEMPOTENCY_KEY_REUSED') {
      setCheckDay(pendingDay.current ?? day);
      return true;
    }
    if (
      !(error instanceof ApiError) ||
      !error.status ||
      error.status >= 500 ||
      error.code === 'REQUEST_IN_PROGRESS'
    ) {
      pendingDay.current ??= day;
    } else {
      pendingDay.current = null;
    }
    return false;
  }
  return { key, checkDay, failed };
}
