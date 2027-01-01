'use client';
import { useEffect, useState } from 'react';
import type { components } from '@beauty/api-client';
import { api } from '@/lib/api';
import { LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { FieldError } from './ui';

type Countries = components['schemas']['LocationCountries'];
export function useSalonCountries() {
  const [countries, setCountries] = useState<Countries | null>(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    api<Countries>('/v1/organizations/location-countries')
      .then((rows) => {
        if (active) setCountries(rows);
      })
      .catch(() => {
        if (active) setCountries([]);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  return {
    countries,
    reload: () => {
      setCountries(null);
      retry((n) => n + 1);
    },
  };
}

export function CountryField({
  countries,
  value,
  onChange,
  company,
  error,
  reload,
  disabled,
}: {
  countries: Countries | null;
  value: string;
  onChange: (country: Countries[number]) => void;
  company?: boolean;
  error?: string;
  reload: () => void;
  disabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const label = company ? t.salonCountry.company : t.salonCountry.location;
  const id = company ? 'company-country' : 'salon-country';
  const unavailable = countries?.length === 0;
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  // Poland first, then by name: the list is long and typing a letter jumps to the name.
  const rows = (countries ?? [])
    .map((c) => ({ ...c, name: names.of(c.country) ?? c.name }))
    .sort(
      (a, b) =>
        Number(b.country === 'PL') - Number(a.country === 'PL') ||
        a.name.localeCompare(b.name, LOCALE_TAGS[locale]),
    );
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        disabled={disabled || !countries?.length}
        aria-invalid={!!error}
        aria-describedby={error ? id + '-error' : undefined}
        onChange={(e) => {
          const row = countries?.find((c) => c.country === e.target.value);
          if (row) onChange(row);
        }}
      >
        {!countries?.some((c) => c.country === value) && (
          <option disabled value={value}>
            {value || t.salonCountry.choose}
          </option>
        )}
        {rows.map((c) => (
          <option key={c.country} value={c.country}>
            {c.name}
            {company ? '' : ' · ' + c.currency}
          </option>
        ))}
      </select>
      <FieldError id={id + '-error'} text={error} />
      {!company && unavailable && (
        <button className="btn btn--small" type="button" onClick={reload}>
          {t.salonCountry.unavailable} ↻
        </button>
      )}
    </div>
  );
}
