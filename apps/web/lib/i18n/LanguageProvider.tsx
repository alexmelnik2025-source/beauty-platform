'use client';

import dynamic from 'next/dynamic';
import { useSelectedLayoutSegment } from 'next/navigation';
import type { ComponentType, ReactNode } from 'react';
import { DASHBOARD_LOCALES, I18nProvider, type Locale } from './index';
import type { Dict } from './pl';

type Props = { children: ReactNode };

function words(locale: Locale, t: Dict): ComponentType<Props> {
  return function Words({ children }) {
    return (
      <I18nProvider locale={locale} t={t}>
        {children}
      </I18nProvider>
    );
  };
}

/**
 * Each language is a file of its own, so the browser loads only the one on the page. The server
 * still renders the whole page (no `loading` here: React keeps the server's text on the screen
 * until the file arrives) and puts a preload link for the file into the HTML.
 */
const LANGUAGES: Record<Locale, ComponentType<Props>> = {
  pl: dynamic<Props>(() => import('./pl').then((m) => words('pl', m.pl))),
  uk: dynamic<Props>(() => import('./uk').then((m) => words('uk', m.uk))),
  ru: dynamic<Props>(() => import('./ru').then((m) => words('ru', m.ru))),
  en: dynamic<Props>(() => import('./en').then((m) => words('en', m.en))),
  tr: dynamic<Props>(() => import('./tr').then((m) => words('tr', m.tr))),
  sq: dynamic<Props>(() => import('./sq').then((m) => words('sq', m.sq))),
  lt: dynamic<Props>(() => import('./lt').then((m) => words('lt', m.lt))),
  de: dynamic<Props>(() => import('./de').then((m) => words('de', m.de))),
  fr: dynamic<Props>(() => import('./fr').then((m) => words('fr', m.fr))),
  es: dynamic<Props>(() => import('./es').then((m) => words('es', m.es))),
  it: dynamic<Props>(() => import('./it').then((m) => words('it', m.it))),
  pt: dynamic<Props>(() => import('./pt').then((m) => words('pt', m.pt))),
};

export function LanguageProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const dashboard = useSelectedLayoutSegment() === 'app';
  const Words = LANGUAGES[dashboard && !DASHBOARD_LOCALES.includes(locale) ? 'en' : locale];
  return <Words>{children}</Words>;
}
