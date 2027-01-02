'use client';

import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { promoDiscount, promoProblem, type PromoWords } from '@/lib/friend-code';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import type { Hold, PromoQuote } from '@/lib/types';
import { FieldError } from '../ui';

/** A friend's link (?ref=…): its code and the words of the promo code in the visitor's language. */
export interface FriendLink {
  code: string;
  words: PromoWords;
}

type Applied = PromoQuote & { checked: string };

/**
 * "Refer a friend" on the website (owner 02.01.2027): the code of the link is put in the promo
 * code field by itself and checked for the held time. It counts only with the server's price, is
 * checked again for another time, and nothing is booked until that price is on the screen.
 */
export function useFriendCode(options: {
  link?: FriendLink;
  hold: Hold | null;
  /** The details or the code are on screen. */
  active: boolean;
  signedIn: boolean;
  tag: string;
  onHoldLost: (error: ApiError) => void;
}) {
  const { link, hold, active, signedIn, tag } = options;
  const { t } = useI18n();
  const [code, setCode] = useState(link?.code ?? '');
  /** The code is checked without a press on "Apply": it came with the link or was applied before. */
  const [auto, setAuto] = useState(!!link);
  const [saved, setSaved] = useState<Applied | null>(null);
  const [problem, setProblem] = useState('');
  const [checking, setChecking] = useState(false);
  const pending = useRef<symbol | null>(null);
  /** An answer is about one held time and one way of knowing the client. */
  const now = hold ? `${hold.holdId} ${signedIn}` : '';
  const quote = saved && saved.checked === now ? saved : null;

  const newPrice = (grosze: number) =>
    fill(link!.words.newPrice, {
      price: formatPrice(grosze, hold!.currency, tag),
      button: t.booking.confirm,
    });
  const reason = (error: unknown) =>
    promoProblem(error instanceof ApiError ? error.code : undefined, link!.words) ??
    errorText(t, error);
  function reject(error: unknown, seen: boolean) {
    setSaved(null);
    setProblem(seen ? `${reason(error)} ${newPrice(hold!.priceGrosze)}` : reason(error));
  }

  /** `seen`: the client has already seen a price with this code. */
  async function check(value: string, seen: boolean) {
    if (!link || !hold || !value) return;
    const current = Symbol();
    pending.current = current;
    setAuto(false);
    setChecking(true);
    setProblem('');
    try {
      const result = await api<PromoQuote>(
        `/v1/${signedIn ? 'client' : 'public'}/holds/${hold.holdId}/promo-code`,
        { method: 'POST', auth: false, body: { holdToken: hold.holdToken, code: value } },
      );
      if (pending.current !== current) return;
      setSaved({ ...result, checked: now });
      setCode(result.code);
      if (seen) setProblem(newPrice(result.totalGrosze));
    } catch (error) {
      if (pending.current !== current) return;
      if (error instanceof ApiError && ['HOLD_EXPIRED', 'NOT_FOUND'].includes(error.code)) {
        setAuto(true);
        options.onHoldLost(error);
      } else reject(error, seen);
    } finally {
      if (pending.current === current) {
        pending.current = null;
        setChecking(false);
      }
    }
  }

  const checkAlone = useEffectEvent(() => void check(code, false));
  const due = active && !!now && !!code && (auto || (!!saved && saved.checked !== now));
  useEffect(() => {
    if (due) checkAlone();
  }, [due, now]);

  function start(value: string) {
    pending.current = null;
    setChecking(false);
    setAuto(false);
    setSaved(null);
    setProblem('');
    setCode(value);
  }

  return {
    link,
    code,
    quote,
    problem,
    /** The price is not settled: booking waits for it. */
    checking: checking || due,
    change: start,
    remove: () => start(''),
    apply: () => void check(code.trim(), false),
    /** A code that is typed but not checked: shows its price or the reason first. */
    settle(): boolean {
      if (!link || quote || problem || !code.trim()) return true;
      void check(code.trim(), false);
      return false;
    },
    /** The server refused the booking because of the code: shows the new price, books nothing. */
    refused(error: unknown): boolean {
      if (!quote || !(error instanceof ApiError) || !error.code.startsWith('PROMO_')) return false;
      if (error.code === 'PROMO_PRICE_CHANGED') void check(quote.code, true);
      else reject(error, true);
      return true;
    },
    /** What goes with the confirmation. */
    body: quote ? { promoCode: { code: quote.code, expectedTotalGrosze: quote.totalGrosze } } : {},
  };
}

/** The field with the friend's code, or the code already counted in the price. */
export function FriendCode({
  friend,
  tag,
  disabled,
}: {
  friend: ReturnType<typeof useFriendCode>;
  tag: string;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const { link, quote } = friend;
  if (!link) return null;
  const words = link.words;
  const money = (grosze: number) => formatPrice(grosze, quote!.currency, tag);
  if (quote)
    return (
      <section className="summary friend-code" data-testid="friend-code" aria-label={words.title}>
        <div className="friend-code__head">
          <span role="status">
            <strong>
              {words.title} {quote.code}
            </strong>
            <br />
            {promoDiscount(quote, words, tag)}
          </span>
          <button
            type="button"
            className="friend-code__remove"
            aria-label={words.remove}
            disabled={disabled}
            onClick={friend.remove}
          >
            ×
          </button>
        </div>
        {quote.referral ? <span className="small muted">{words.friendNote}</span> : null}
        <dl className="friend-code__price">
          <dt>{words.servicePrice}</dt>
          <dd>{money(quote.priceGrosze)}</dd>
          <dt>{quote.referral ? words.friendDiscount : words.title}</dt>
          <dd>−{money(quote.discountGrosze)}</dd>
          <dt>
            <strong>{words.servicePay}</strong>
          </dt>
          <dd>
            <strong>{money(quote.totalGrosze)}</strong>
          </dd>
        </dl>
        <FieldError id="friend-code-error" text={friend.problem} />
      </section>
    );
  const off = disabled || friend.checking || !friend.code.trim();
  return (
    <section className="summary friend-code" data-testid="friend-code">
      <label className="field">
        <span>{words.title}</span>
        <input
          value={friend.code}
          placeholder={words.placeholder}
          maxLength={100}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={friend.problem ? true : undefined}
          aria-describedby={friend.problem ? 'friend-code-error' : undefined}
          onChange={(e) => friend.change(e.target.value)}
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (!off) friend.apply();
          }}
        />
      </label>
      <FieldError id="friend-code-error" text={friend.problem} />
      <button
        type="button"
        className="btn btn--quiet btn--small"
        aria-disabled={off}
        onClick={() => {
          if (!off) friend.apply();
        }}
      >
        {friend.checking ? t.common.loading : words.apply}
      </button>
    </section>
  );
}
