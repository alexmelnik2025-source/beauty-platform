import { createContext, useEffect, useRef, useState } from 'react';
import type { BusinessApi, LocationCountry, Locale } from './api';

export const SalonCurrencyContext = createContext<
  ((locationId: string, currency: string) => void) | null
>(null);

// Dropping a broken row could make the form auto-select the only remaining country.
function checkedCountries(rows: LocationCountry[]): LocationCountry[] | 'failed' {
  if (!Array.isArray(rows)) return 'failed';
  const countries = new Map<string, LocationCountry>();
  const fields = ['country', 'name', 'timezone', 'currency', 'postalCodePattern'] as const;
  for (const row of rows) {
    if (fields.some((key) => typeof row?.[key] !== 'string' || !row[key].trim())) return 'failed';
    if (!/^[A-Z]{2}$/.test(row.country) || !/^[A-Z]{3}$/.test(row.currency)) return 'failed';
    const prior = countries.get(row.country);
    if (prior && fields.some((key) => prior[key] !== row[key])) return 'failed';
    // Compile here so a malformed pattern reaches the existing load error handler.
    new RegExp(row.postalCodePattern);
    countries.set(row.country, row);
  }
  return [...countries.values()];
}

export function useSalonCountries(api: BusinessApi, locale: Locale, enabled = true) {
  const [rows, setRows] = useState<LocationCountry[] | null | 'failed'>(null);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const request = ++generation.current;
    setRows(null);
    api
      .locationCountries()
      .then((data) => {
        if (generation.current === request) setRows(checkedCountries(data));
      })
      .catch(() => {
        if (generation.current === request) setRows('failed');
      });
    return () => {
      generation.current++;
    };
  }, [api, enabled, attempt]);
  const countries = Array.isArray(rows) ? rows : [];
  const options = countries.map((c) => {
    let label = c.name;
    try {
      const localized = new Intl.DisplayNames([locale], { type: 'region' }).of(c.country);
      if (localized?.trim() && localized !== c.country) label = localized;
    } catch {
      // Some Hermes versions do not provide localized region names.
    }
    return { value: c.country, label };
  });
  return {
    countries,
    options,
    failed: rows === 'failed',
    loading: rows === null,
    reload: () => {
      generation.current++;
      setRows(null);
      setAttempt((n) => n + 1);
    },
  };
}
