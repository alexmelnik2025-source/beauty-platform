'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { salonTag } from '@/lib/us';
import type { PublicReviews } from '@/lib/types';
import { ReportForm } from '../complaints/ReportForm';
import { SalonReply } from './SalonReply';
import { StarFilter } from './StarFilter';
import { FieldError } from '../ui';
import { Stars } from './Stars';

/**
 * Task 165b: reviews on the salon page — the average, the averages of the specialists and the
 * newest reviews (no client data). An explicit message while reviews are disabled.
 * Task 380: "★ 5 (12)" chips — only the reviews with that many stars.
 */
export function SalonReviews({
  slug,
  timeZone,
  only,
}: {
  slug: string;
  timeZone: string;
  /** On a specialist's own page: their reviews only, with the numbers the page already has. */
  only?: { id: string; rating: number | null; reviewCount: number };
}) {
  const { t, locale } = useI18n();
  const tag = salonTag(locale, timeZone);
  const [page, setPage] = useState<PublicReviews | null>(null);
  const [staffId, setStaffId] = useState<string | null>(only?.id ?? null);
  const [rating, setRating] = useState<number | null>(null);
  const [stars, setStars] = useState<number[]>([]);
  const [items, setItems] = useState<PublicReviews['items']>([]);
  const [next, setNext] = useState<string | null>(null);
  /**
   * Task 803: "Pokaż więcej" — one request at a time (a second tap does not add the same reviews
   * twice), and a refused one is said under the button (owner's rule: errors where the action
   * is) instead of nothing happening.
   */
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');

  useEffect(() => {
    // Task 803: a slow answer for the filter chosen before does not replace the newer one.
    let current = true;
    setMoreError('');
    api<PublicReviews>(`/v1/public/locations/${slug}/reviews`, {
      auth: false,
      query: { ...(staffId ? { staffId } : {}), ...(rating ? { rating: String(rating) } : {}) },
    })
      .then((res) => {
        if (!current) return;
        if (!res.enabled || ((only || !staffId) && !rating)) setPage(res);
        setStars(res.stars);
        setItems(res.items);
        setNext(res.nextBefore);
      })
      .catch(() => {
        if (current) setPage(null);
      });
    return () => {
      current = false;
    };
  }, [slug, staffId, rating, only]);

  if (page?.enabled === false)
    return (
      <p className="small muted" role="status">
        {t.reviews.disabled}
      </p>
    );
  // The line is there from the start when its numbers are known, so nothing below it moves.
  const average = page?.average ?? only?.rating ?? null;
  const count = page?.count ?? only?.reviewCount ?? 0;
  if ((page ? !page.enabled : !only) || count === 0 || average === null) return null;

  async function more() {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    setMoreError('');
    try {
      const res = await api<PublicReviews>(`/v1/public/locations/${slug}/reviews`, {
        auth: false,
        query: {
          before: next,
          ...(staffId ? { staffId } : {}),
          ...(rating ? { rating: String(rating) } : {}),
        },
      });
      if (!res.enabled) {
        setPage(res);
        return;
      }
      setItems((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...res.items.filter((r) => !seen.has(r.id))];
      });
      setNext(res.nextBefore);
    } catch (err) {
      setMoreError(errorText(t, err));
    } finally {
      setLoadingMore(false);
    }
  }

  const one = new Intl.NumberFormat(tag, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const date = (iso: string) =>
    new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric' }).format(
      new Date(iso),
    );

  return (
    <details className="salon-reviews small">
      <summary>
        <Stars value={average} />{' '}
        <span>{fill(t.reviews.summary, { avg: one.format(average), count: String(count) })}</span>
      </summary>
      <div className="stack">
        {!only && page && page.staff.length > 1 ? (
          <div className="chips" role="group" aria-label={t.reviews.bySpecialist}>
            <button
              type="button"
              aria-pressed={staffId === null}
              onClick={() => {
                setStaffId(null);
                setRating(null);
              }}
            >
              {t.reviews.everyone}
            </button>
            {page.staff.map((s) => (
              <button
                key={s.staffId}
                type="button"
                aria-pressed={staffId === s.staffId}
                onClick={() => {
                  setStaffId(s.staffId);
                  setRating(null);
                }}
              >
                {s.displayName} ★ {s.average === null ? '' : one.format(s.average)} ({s.count})
              </button>
            ))}
          </div>
        ) : null}
        <StarFilter stars={stars} value={rating} onChange={setRating} />
        <ul className="review-list">
          {items.map((r) => (
            <li key={r.id}>
              <div className="review-head">
                <Stars value={r.rating} />
                <span className="muted">
                  {r.staffName} · {r.serviceName} · {date(r.createdAt)}
                </span>
              </div>
              {r.text ? <p className="review-text">{r.text}</p> : null}
              <SalonReply text={r.reply} />
              <ReportForm
                send={(why) =>
                  api('/v1/client/reports', {
                    method: 'POST',
                    body: { reviewId: r.id, ...why },
                    auth: false,
                  })
                }
              />
            </li>
          ))}
        </ul>
        {next ? (
          <div>
            <button
              type="button"
              className="btn btn--quiet"
              disabled={loadingMore}
              aria-describedby={moreError ? 'salon-reviews-more-error' : undefined}
              onClick={() => void more()}
            >
              {t.reviews.more}
            </button>
            <FieldError id="salon-reviews-more-error" text={moreError} />
          </div>
        ) : null}
      </div>
    </details>
  );
}
