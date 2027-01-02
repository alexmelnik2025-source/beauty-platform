import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ApiError, type ClientApi, type Hold, type Locale, type PromoQuote } from '../../api';
import { formatPrice } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { promoProblem, promoWords } from './promoWords';

type Applied = PromoQuote & { holdId: string; personId: string };

/**
 * The promo code of a booking that is not made yet. A code counts only with the server's price for
 * this held time and this client: after another time or service it is checked again, and nothing
 * can be booked until the new price is on the screen.
 */
export function useHoldPromo(options: {
  api: ClientApi;
  hold: Hold | null;
  personId?: string;
  /** A friend's code from the link the booking was opened with. */
  linkCode?: string;
  /** The summary is open. */
  active: boolean;
  t: Dictionary;
  locale: Locale;
  onSessionEnded: () => void;
  /** The held time is gone. */
  onHoldLost: (error: ApiError) => void;
}) {
  const { api, hold, personId, active, t, locale } = options;
  const holdId = hold?.holdId;
  // The code of the link belongs to the booking, not to an account: it stays until the client
  // removes or changes it, also when another client signs in.
  const [link, setLink] = useState(options.linkCode ?? '');
  /** The code of the link still has to be checked for this client. */
  const [linkDue, setLinkDue] = useState(!!link);
  const [code, setCode] = useState(link);
  const [saved, setSaved] = useState<Applied | null>(null);
  const [problem, setProblem] = useState('');
  const [checking, setChecking] = useState(false);
  const pending = useRef<symbol | null>(null);
  const stale = !!saved && (saved.holdId !== holdId || saved.personId !== personId);
  const unsettled = checking || stale;

  /** What the client is asked to agree to when the price they saw no longer holds. */
  function newPrice(grosze: number) {
    return fill(promoWords[locale].newPrice, {
      price: formatPrice(grosze, hold!.currency, locale),
      button: t.book.reserve,
    });
  }

  function reject(value: string, error: unknown, again: boolean) {
    setSaved(null);
    setCode(value);
    const reason = promoProblem(error, t, locale);
    setProblem(again ? `${reason} ${newPrice(hold!.priceGrosze)}` : reason);
  }

  /** `again` = the client has already seen a price with this code. */
  async function check(value: string, again: 'moved' | 'priceChanged' | false) {
    if (!hold || !personId || pending.current) return;
    const current = Symbol();
    pending.current = current;
    setChecking(true);
    setProblem('');
    try {
      const result = await withNetworkTimeout(api.promoQuote(hold, value));
      if (pending.current !== current) return;
      if (
        !result ||
        ![result.priceGrosze, result.discountGrosze, result.totalGrosze].every(
          (amount) => Number.isSafeInteger(amount) && amount >= 0,
        ) ||
        result.priceGrosze - result.discountGrosze !== result.totalGrosze
      )
        throw new TypeError('Invalid promo quote');
      setSaved({ ...result, holdId: hold.holdId, personId });
      setCode('');
      if (again === 'priceChanged') setProblem(newPrice(result.totalGrosze));
    } catch (error) {
      if (pending.current !== current) return;
      if (error instanceof ApiError && error.status === 401) options.onSessionEnded();
      else if (error instanceof ApiError && ['HOLD_EXPIRED', 'NOT_FOUND'].includes(error.code!))
        options.onHoldLost(error);
      else reject(value, error, !!again);
    } finally {
      if (pending.current === current) {
        pending.current = null;
        setChecking(false);
      }
    }
  }

  function stop() {
    pending.current = null;
    setChecking(false);
  }
  /** Another client: nothing typed by the last one stays, only the code of the link. */
  function forget() {
    stop();
    setSaved(null);
    setCode(link);
    setLinkDue(!!link);
    setProblem('');
  }
  function dropLink() {
    setLink('');
    setLinkDue(false);
  }
  function clear() {
    stop();
    dropLink();
    setSaved(null);
    setCode('');
    setProblem('');
  }

  // Leaving the summary also invalidates a pending check, even if the hold stays the same.
  const owner = useRef(personId);
  const changeOwner = useEffectEvent(() => {
    if (!personId) return;
    if (owner.current && owner.current !== personId) forget();
    owner.current = personId;
  });
  useEffect(() => {
    changeOwner();
    return stop;
  }, [active, holdId, personId]);
  const checkAgain = useEffectEvent(() => {
    if (saved && (!owner.current || saved.personId === owner.current))
      void check(saved.code, 'moved');
  });
  useEffect(() => {
    if (active && stale) checkAgain();
  }, [active, stale, holdId, personId]);

  // The code of the link needs no "Apply": its price or the reason against it is there at once.
  const checkLink = useEffectEvent(() => {
    setLinkDue(false);
    void check(link, false);
  });
  const linkReady = active && linkDue && !!holdId && !!personId && !checking;
  useEffect(() => {
    if (linkReady) checkLink();
  }, [linkReady]);

  return {
    code,
    /** The code on this booking, also while its price is being checked again. */
    applied: saved?.code,
    /** The server's price with the code; null = the price of the held time. */
    quote: unsettled ? null : saved,
    problem,
    /** The price is not settled: booking waits for it. */
    checking: unsettled,
    change(value: string) {
      stop();
      dropLink();
      setCode(value);
      setProblem('');
    },
    apply() {
      if (code.trim()) void check(code.trim(), false);
    },
    clear,
    forget,
    /** The server refused the booking because of the code: show the new price, book nothing. */
    refused(error: ApiError, value: string) {
      if (error.code === 'PROMO_PRICE_CHANGED') void check(value, 'priceChanged');
      else reject(value, error, true);
    },
  };
}
