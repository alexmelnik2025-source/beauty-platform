import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientApi, Locale } from '../../api';
import {
  mergeOffers,
  validateOffers,
  type Offer,
  type OfferQuery,
  type OfferSearch,
} from '../../offers';
import { withNetworkTimeout } from '../../withNetworkTimeout';

/** Free times older than this are read again when the client comes back to the results. */
const FRESH_MS = 60_000;

type Found = {
  answer: OfferSearch;
  items: Offer[];
  for: string;
  key: string;
  at: number;
  locale: Locale;
};

/**
 * The results of one search. A changed search hides the old results at once and an answer that
 * comes late is dropped; only the client's own place, found meanwhile, keeps them on the screen.
 */
export function useOffers(
  api: ClientApi,
  locale: Locale,
  query: OfferQuery | null,
  /** The results stay, but nothing is read: another view shows the search. */
  paused = false,
) {
  const key = query && JSON.stringify(query);
  const subject = query && JSON.stringify({ ...query, near: undefined });
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState<{ key: string; error: unknown; page: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const current = useRef({ query, subject, key, found });
  current.current = { query, subject, key, found };

  const load = useCallback(
    async (page: number) => {
      const asked = current.current;
      if (!asked.query || !asked.key || !asked.subject) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setBusy(true);
      setFailed(null);
      try {
        const answer = validateOffers(
          await withNetworkTimeout(
            api.searchOffers({ ...asked.query, page }, locale, controller.signal),
          ),
        );
        if (controller.signal.aborted) return;
        setFound((old) => ({
          answer,
          items:
            page > 1 && old?.for === asked.subject
              ? mergeOffers(old.items, answer.items)
              : answer.items,
          for: asked.subject!,
          key: asked.key!,
          at: Date.now(),
          locale,
        }));
      } catch (error) {
        if (controller.signal.aborted) return;
        controller.abort();
        setFailed({ key: asked.key, error, page });
      }
      if (request.current === controller) setBusy(false);
    },
    [api, locale],
  );

  useEffect(() => {
    const old = current.current.found;
    const fresh = old?.key === key && old?.locale === locale && Date.now() - old.at < FRESH_MS;
    if (!key || paused || fresh) {
      setBusy(false);
      return;
    }
    void load(1);
    return () => request.current?.abort();
  }, [key, load, paused, locale]);

  const fits = found !== null && found.for === subject;
  const error = failed && failed.key === key ? failed : null;
  return {
    answer: fits ? found.answer : null,
    items: fits ? found.items : EMPTY,
    // Before the effect has run the new search counts as being read already.
    busy: key !== null && !paused && (busy || (!fits && !error)),
    error: error?.error ?? null,
    more: () => void load((found?.answer.page ?? 0) + 1),
    retry: () => void load(error?.page ?? 1),
    /** After a salon or a booking was open over the results. */
    refresh: () => {
      const old = current.current.found;
      if (current.current.key && old && Date.now() - old.at > FRESH_MS) void load(1);
    },
  };
}
const EMPTY: Offer[] = [];
