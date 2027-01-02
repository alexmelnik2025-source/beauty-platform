'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { OpenNow } from '@/components/OpenNow';
import { api, ApiError } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import { useOnReturn } from '@/lib/on-return';
import type { ClientFavorites as Favorites, FavoriteSalon } from '@/lib/types';
import { FieldError, RetryBox, Spinner } from '../ui';

/**
 * Task 404: "Ulubione" in "Moje wizyty" on the site, as in the client app (task 61): the saved
 * salons, newest first, with "Otwarte teraz", "Umów wizytę" and "Usuń z ulubionych". A salon
 * that stopped online booking stays on the list, greyed out.
 */
export function ClientFavorites({ onSignedOut }: { onSignedOut: () => void }) {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<FavoriteSalon[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  // Task 734 (owner's rule: errors where the action is): a refused "Usuń z ulubionych" is said
  // under that salon's buttons, not as a line above the list.
  const [removeError, setRemoveError] = useState<{ slug: string; text: string } | null>(null);

  // Only the latest answer counts; once the tab is closed, none does.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const res = await api<Favorites>('/v1/client/favorites', { auth: false });
      if (request !== latest.current) return;
      setItems(res.items);
      setError('');
    } catch (err) {
      if (request !== latest.current) return;
      if (err instanceof ApiError && err.status === 401) onSignedOut();
      else setError(errorText(t, err));
    }
  }, [t, onSignedOut]);
  useEffect(() => {
    void load();
    return () => {
      latest.current++;
    };
  }, [load]);
  useOnReturn(load);

  async function remove(slug: string) {
    setBusy(slug);
    setRemoveError(null);
    try {
      await api(`/v1/client/favorites/${encodeURIComponent(slug)}`, {
        method: 'DELETE',
        auth: false,
      });
      // A list read before the removal must not bring the salon back.
      latest.current++;
      setItems((list) => (list ?? []).filter((s) => s.slug !== slug));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignedOut();
      else setRemoveError({ slug, text: errorText(t, err) });
    } finally {
      setBusy(null);
    }
  }

  // A failed refresh keeps the salons already shown.
  if (items === null)
    return error ? <RetryBox onRetry={() => void load()}>{error}</RetryBox> : <Spinner />;
  return (
    <section className="stack" aria-label={t.favorites.tab}>
      {items.length === 0 ? <p className="note">{t.favorites.empty}</p> : null}
      <ul className="list">
        {items.map((salon) => (
          <li key={salon.slug} data-bookable={salon.bookable ? undefined : 'false'}>
            <article className="stack directory-salon grow" aria-label={salon.name}>
              <h2>
                <Link href={`/${locale}/b/${salon.slug}`}>{salon.name}</Link>
              </h2>
              <span className="muted small">
                {salon.addressLine}, {salon.postalCode} {salon.city}
              </span>
              {salon.bookable ? (
                <OpenNow salon={salon} />
              ) : (
                <span className="small muted">{t.favorites.notBookable}</span>
              )}
              <div className="row">
                {salon.bookable ? (
                  <Link className="btn btn--small" href={`/${locale}/b/${salon.slug}`}>
                    {t.directory.book}
                  </Link>
                ) : null}
                <button
                  type="button"
                  className="btn btn--quiet btn--small"
                  aria-label={`${t.favorites.remove}: ${salon.name}`}
                  disabled={busy === salon.slug}
                  aria-describedby={
                    removeError?.slug === salon.slug
                      ? `favorite-remove-error-${salon.slug}`
                      : undefined
                  }
                  onClick={() => void remove(salon.slug)}
                >
                  {t.favorites.remove}
                </button>
              </div>
              {removeError?.slug === salon.slug ? (
                <FieldError id={`favorite-remove-error-${salon.slug}`} text={removeError.text} />
              ) : null}
            </article>
          </li>
        ))}
      </ul>
    </section>
  );
}
