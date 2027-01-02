'use client';

import { useEffect, useState } from 'react';
import { ErrorBox, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import type { LoyaltyResults as Results } from '@/lib/types';
import { resultsWords } from './resultsWords';

/**
 * N16 "Wyniki" (docs/vibni/bonusy-9-programma.png): what the bonus program gave and cost, a
 * currency at a time, and who came again with and without bonuses. Owner and managers only.
 */
export function LoyaltyResults({ org, tag }: { org: string; tag: string }) {
  const { t, locale } = useI18n();
  const w = resultsWords(locale);
  const [months, setMonths] = useState(3);
  const [shown, setShown] = useState<{ months: number; data: Results } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    api<Results>(`${org}/loyalty/results`, { query: { months } })
      .then((data) => active && setShown({ months, data }))
      .catch((err) => active && setError(errorText(t, err)));
    return () => {
      active = false;
    };
  }, [org, months, t]);

  const data = shown?.months === months ? shown.data : null;
  const day = (date: string) =>
    new Date(date).toLocaleDateString(tag, { timeZone: 'UTC', dateStyle: 'medium' });
  return (
    <section className="section" aria-labelledby="loyalty-results">
      <h2 id="loyalty-results">{w.row}</h2>
      <div role="group" aria-labelledby="loyalty-results" className="tabs">
        {(
          [
            [1, w.month],
            [3, w.quarter],
            [12, w.year],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={months === value}
            onClick={() => setMonths(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {error ? <ErrorBox>{error}</ErrorBox> : data ? null : <Spinner />}
      {data ? (
        <>
          {data.wholeSalon ? null : <p className="small muted">{w.branches}</p>}
          {data.currencies.map((row) => {
            const money = (grosze: number) => formatPrice(grosze, row.currency, tag);
            const lines = [
              [w.issued, money(row.issuedGrosze)],
              [w.spent, money(row.spentGrosze)],
              row.heldGrosze === null ? null : [w.held, money(row.heldGrosze), w.heldHint],
              row.expiredGrosze === null ? null : [w.expired, money(row.expiredGrosze)],
              [
                w.cost,
                row.costPercent === null ? w.nobody : `${row.costPercent.toLocaleString(tag)}%`,
                w.costHint,
              ],
            ].filter((line) => line !== null);
            return (
              <div key={row.currency} role="group" aria-label={row.currency}>
                {data.currencies.length > 1 ? <h3>{row.currency}</h3> : null}
                <ul className="history">
                  {lines.map(([label, value, hint]) => (
                    <li key={label} style={{ flexWrap: 'wrap' }}>
                      <span>
                        {label}
                        {hint ? (
                          <span className="small muted" style={{ display: 'block' }}>
                            {hint}
                          </span>
                        ) : null}
                      </span>
                      <strong style={{ marginLeft: 'auto' }}>{value}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <h3>{w.returned}</h3>
          <ul className="history">
            {(
              [
                [w.withBonuses, data.returns.withBonuses],
                [w.withoutBonuses, data.returns.withoutBonuses],
              ] as const
            ).map(([label, { clients, returned, percent }]) => (
              <li key={label} style={{ flexWrap: 'wrap' }}>
                <span>{label}</span>
                <strong style={{ marginLeft: 'auto' }}>
                  {percent === null ? w.nobody : `${percent}% · ${returned}/${clients}`}
                </strong>
                <span
                  aria-hidden
                  style={{
                    flexBasis: '100%',
                    height: 10,
                    borderRadius: 5,
                    background: 'var(--line)',
                  }}
                >
                  <span
                    style={{
                      display: 'block',
                      height: 10,
                      borderRadius: 5,
                      width: `${percent ?? 0}%`,
                      background: 'var(--ink)',
                    }}
                  />
                </span>
              </li>
            ))}
          </ul>
          <p className="small muted">{w.notProof}</p>
          <p className="small muted">
            {fill(w.period, { from: day(data.returns.from), to: day(data.returns.to) })}
          </p>
        </>
      ) : null}
    </section>
  );
}
