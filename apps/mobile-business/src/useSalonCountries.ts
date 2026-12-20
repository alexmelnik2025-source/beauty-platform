import { createContext, useEffect, useState } from 'react';
import type { BusinessApi, LocationCountry, Locale } from './api';

export const SalonCurrencyContext = createContext<
  ((locationId: string, currency: string) => void) | null
>(null);

export function useSalonCountries(api: BusinessApi, locale: Locale, enabled = true) {
  const [rows, setRows] = useState<LocationCountry[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    api
      .locationCountries()
      .then((data) => {
        if (active) setRows(data);
      })
      .catch(() => {
        if (active) setRows([]);
      });
    return () => {
      active = false;
    };
  }, [api, enabled, attempt]);
  const countries = rows ?? [];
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
    loading: rows === null,
    reload: () => {
      setRows(null);
      setAttempt((n) => n + 1);
    },
  };
}
