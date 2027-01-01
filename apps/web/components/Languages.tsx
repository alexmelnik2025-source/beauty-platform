'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { errorText, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { SPOKEN, type Spoken, type Staff } from '@/lib/types';
import { FieldError } from './ui';

export type { Spoken };
export { SPOKEN };

/** Short labels as clients know them: flags of the countries, not ISO language codes. */
const SHORT = Object.fromEntries(
  SPOKEN.map((code) => [code, code === 'uk' ? 'UA' : code === 'be' ? 'BY' : code.toUpperCase()]),
) as Record<Spoken, string>;
export const SPOKEN_SHORT = SHORT;

/** Shown at once; the other forty are found by typing. */
const COMMON = SPOKEN.slice(0, 5);

/** Without letter marks and case, so "wlo" finds "włoski". */
const plain = (text: string) =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ł', 'l');

/** Toggle buttons for the spoken languages; keeps the order in which they were chosen. */
export function LanguagePicker({
  value,
  onChange,
  title,
  hint,
}: {
  value: Spoken[];
  onChange: (next: Spoken[]) => void;
  title: string;
  hint?: string;
}) {
  const { t, locale } = useI18n();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const addRef = useRef<HTMLButtonElement>(null);
  const shown = SPOKEN.filter((code) => COMMON.includes(code) || value.includes(code));
  const found = SPOKEN.filter(
    (code) => !shown.includes(code) && plain(t.languages.names[code]).includes(plain(query.trim())),
  ).sort((a, b) => t.languages.names[a].localeCompare(t.languages.names[b], LOCALE_TAGS[locale]));
  const toggle = (code: Spoken) => {
    const on = value.includes(code);
    onChange(on ? value.filter((c) => c !== code) : [...value, code]);
    // The button just pressed goes away with a language outside the common ones.
    if (!on || !COMMON.includes(code)) addRef.current?.focus({ preventScroll: true });
  };
  const button = (code: Spoken) => (
    <button
      key={code}
      type="button"
      aria-pressed={value.includes(code)}
      onClick={() => toggle(code)}
    >
      <b>{SHORT[code]}</b> {t.languages.names[code]}
    </button>
  );
  return (
    <fieldset className="field lang-picker">
      <legend>{title}</legend>
      <div className="chips" role="group" aria-label={title}>
        {shown.map(button)}
        <button
          ref={addRef}
          type="button"
          aria-expanded={adding}
          onClick={() => {
            setAdding(!adding);
            setQuery('');
          }}
        >
          + {t.languages.add}
        </button>
      </div>
      {adding ? (
        <div className="lang-picker-more">
          <input
            type="search"
            autoComplete="off"
            aria-label={t.languages.search}
            placeholder={t.languages.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // The picker sits inside forms: Enter here must not save them.
              if (e.key === 'Enter') e.preventDefault();
            }}
          />
          <div className="chips" role="group" aria-label={t.languages.add}>
            {found.map(button)}
          </div>
          {found.length === 0 ? <small role="status">{t.languages.notFound}</small> : null}
        </div>
      ) : null}
      {hint ? <small className="muted">{hint}</small> : null}
    </fieldset>
  );
}

/**
 * Owner 01.01.2027: the salon's languages are those of its specialists, so here they are only
 * listed with who speaks them; the salon's own old list shows while no specialist has chosen any.
 */
export function SalonLanguages({ base, own }: { base: string; own: Spoken[] }) {
  const { t, locale } = useI18n();
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api<Staff[]>(`${base}/staff`).then(
      (list) => alive && setStaff(list),
      (err) => alive && setError(errorText(t, err)),
    );
    return () => {
      alive = false;
    };
  }, [base, t]);
  // Those clients can book — the same rule as in the catalogue.
  const team = (staff ?? []).filter((s) => s.active && s.serviceIds.length > 0);
  const spoken = SPOKEN.filter((code) => team.some((s) => s.languages.includes(code)));
  return (
    <section className="field" aria-labelledby="salon-languages">
      <h3 id="salon-languages">{t.languages.salonTitle}</h3>
      <FieldError id="salon-languages-error" text={error} />
      {staff ? (
        <ul className="list salon-languages" data-testid="salon-languages">
          {(spoken.length > 0 ? spoken : own).map((code) => (
            <li key={code}>
              <strong>{t.languages.names[code]}</strong>{' '}
              <span className="small muted">
                {team
                  .filter((s) => s.languages.includes(code))
                  .map((s) => s.displayName)
                  .join(', ')}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <small className="muted">{t.languages.fromTeam}</small>
      <Link className="btn btn--quiet" href={`/${locale}/app/team`}>
        {t.languages.toTeam}
      </Link>
    </section>
  );
}

/** Small "PL · UA · RU" badges for the booking page; the full names are read by screen readers. */
export function LanguageBadges({ codes, label }: { codes: Spoken[]; label?: string }) {
  const { t } = useI18n();
  if (codes.length === 0) return null;
  const names = codes.map((c) => t.languages.names[c]).join(', ');
  return (
    <span
      className="lang-badges"
      role="note"
      aria-label={`${label ?? t.languages.speaks}: ${names}`}
    >
      {label ? (
        <span className="small muted" aria-hidden="true">
          {label}
        </span>
      ) : null}
      {codes.map((c) => (
        <span key={c} className="chip" title={t.languages.names[c]} aria-hidden="true">
          {SHORT[c]}
        </span>
      ))}
    </span>
  );
}
