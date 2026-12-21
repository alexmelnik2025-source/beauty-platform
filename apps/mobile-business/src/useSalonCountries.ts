import { createContext, useEffect, useRef, useState } from 'react';
import type { BusinessApi, LocationCountry, Locale } from './api';

export const SalonCurrencyContext = createContext<
  ((locationId: string, currency: string) => void) | null
>(null);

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
        if (generation.current === request) setRows(data);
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
      label = new Intl.DisplayNames([locale], { type: 'region' }).of(c.country) ?? label;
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
