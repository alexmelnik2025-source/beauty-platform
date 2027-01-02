'use client';

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { deviceTimeZone, isUsTimeZone } from '../us';
import type { Locale } from './languages';
import type { Dict } from './pl';

export * from './languages';

interface I18n {
  locale: Locale;
  t: Dict;
  /** The language's own words and, for `en` and `es`, its American variant (./publicEnUS, ./publicEsUS). */
  words: { base: Dict; american?: Dict };
  setSalonZone: (timeZone: string | undefined) => void;
}

const I18nContext = createContext<I18n | null>(null);

const never = () => () => undefined;
const inAmerica = () => isUsTimeZone(deviceTimeZone());

/** The texts of one language for everything inside (LanguageProvider picks and loads them). */
export function I18nProvider({
  locale,
  t: base,
  american,
  children,
}: {
  locale: Locale;
  t: Dict;
  /** American English or Spanish: for a salon in the USA, and on a US device with no salon. */
  american?: Dict;
  children: ReactNode;
}) {
  // The root layout sets lang from the URL, including client-only languages.
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const [salonZone, setSalonZone] = useState<string>();
  // The server does not know where the reader is: its words stay until the page is alive.
  const usDevice = useSyncExternalStore(never, inAmerica, () => false);
  const us = salonZone ? isUsTimeZone(salonZone) : usDevice;
  const value = useMemo(
    () => ({ locale, t: (us && american) || base, words: { base, american }, setSalonZone }),
    [locale, base, american, us],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** A page of one salon known on the server: American words in the USA, the usual ones elsewhere. */
export function SalonWords({ timeZone, children }: { timeZone?: string; children: ReactNode }) {
  const outer = useContext(I18nContext);
  const value = useMemo(() => {
    if (!outer || !timeZone) return outer;
    const { base, american } = outer.words;
    return { ...outer, t: (isUsTimeZone(timeZone) && american) || base };
  }, [outer, timeZone]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** The same for a page that learns its salon in the browser; the words follow while it is open. */
export function useSalonWords(timeZone: string | undefined): void {
  const setSalonZone = useContext(I18nContext)?.setSalonZone;
  useLayoutEffect(() => {
    setSalonZone?.(timeZone);
    return () => setSalonZone?.(undefined);
  }, [setSalonZone, timeZone]);
}

export function useI18n(): { locale: Locale; t: Dict } {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n outside I18nProvider');
  return value;
}

/** A translated message for an API error code (falls back to a generic one). */
export function errorText(t: Dict, error: unknown): string {
  if (error instanceof Error && 'code' in error) {
    const code = String((error as { code: unknown }).code);
    if (code === 'NETWORK') return t.errors.network;
    // The server says it in the person's language, also to older versions of the apps.
    if (code === 'SALES_TAX_ADDED') return error.message;
    const known = (t.errors as Record<string, string>)[code];
    if (known) return known;
  }
  return t.errors.generic;
}

/**
 * Salon side (calendar): a taken time is not "just taken" — the specialist already has a
 * visit then (owner's test 03.11.2026, T10).
 */
export function calendarErrorText(t: Dict, error: unknown): string {
  if (error instanceof Error && 'code' in error && error.code === 'SLOT_TAKEN') {
    return t.errors.STAFF_BUSY;
  }
  return errorText(t, error);
}
