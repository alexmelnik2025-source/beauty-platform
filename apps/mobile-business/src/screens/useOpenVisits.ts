import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, type BusinessApi, type OpenVisits } from '../api';
import { isScheduleDate } from '../day';
import { screenRead } from '../network';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';

const PAGE = 100;
/** The server's own ceiling; the rest comes up as the first ones are closed. */
const MOST = 1000;
const cache = new SalonReadCache<OpenVisits>();

export function isUsableOpenVisit(visit: OpenVisits['visits'][number]) {
  return (
    typeof visit?.appointmentId === 'string' &&
    !!visit.appointmentId.trim() &&
    typeof visit.date === 'string' &&
    isScheduleDate(visit.date) &&
    typeof visit.time === 'string' &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(visit.time) &&
    (visit.customerName == null || typeof visit.customerName === 'string') &&
    typeof visit.serviceName === 'string' &&
    typeof visit.staffName === 'string'
  );
}

function initialState(salon: SalonChoice) {
  return { salon, list: cache.peek(salon) ?? null, failure: null as unknown, loading: true };
}

/** Visits not closed as they are now: read when the screen opens and after every visit card. */
export function useOpenVisits(api: BusinessApi, salon: SalonChoice) {
  const [state, setState] = useState(() => initialState(salon));
  const { list, failure, loading } = state.salon === salon ? state : initialState(salon);
  const limit = useRef(PAGE);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    // Only the newest answer counts: an older one may still have a visit closed since.
    request.current?.abort();
    const controller = screenRead(() => void load());
    request.current = controller;
    const { signal } = controller;
    setState((previous) =>
      previous.salon === salon
        ? { ...previous, loading: true, failure: null }
        : initialState(salon),
    );
    try {
      const next = await withNetworkTimeout(
        api.openVisits(salon.locationId, limit.current, signal),
        signal,
      );
      if (signal.aborted) return;
      if (
        !Array.isArray(next?.visits) ||
        !Array.isArray(next.days) ||
        !Number.isSafeInteger(next.total) ||
        next.total < next.visits.length ||
        (next.total > 0 && !next.visits.some(isUsableOpenVisit))
      ) {
        throw new ApiError(200, 'Invalid open visits');
      }
      cache.set(salon, next);
      setState({ salon, list: next, loading: false, failure: null });
    } catch (cause) {
      if (!signal.aborted)
        setState((previous) => ({ ...previous, failure: cause, loading: false }));
    }
  }, [api, salon]);

  useEffect(() => {
    limit.current = PAGE;
    void load();
    return () => request.current?.abort();
  }, [load]);

  /** Everything the server gives: who works on a day is known only from its visits. */
  const more =
    list && limit.current < MOST && list.visits.length < Math.min(list.total, MOST)
      ? () => {
          limit.current = MOST;
          return load();
        }
      : undefined;
  return { list, failure, loading, load, more };
}

export type OpenVisitsState = ReturnType<typeof useOpenVisits>;
