'use client';

import dynamic from 'next/dynamic';
import { useSelectedLayoutSegment } from 'next/navigation';
import type { ComponentType, ReactNode } from 'react';
import { DASHBOARD_LOCALES, I18nProvider, type Locale } from './index';
import type { Dict } from './pl';

/** `dashboard`: the salon's cabinet, which chooses its American words by its own salon. */
type Props = { children: ReactNode; dashboard: boolean };

function words(locale: Locale, t: Dict, american?: Dict): ComponentType<Props> {
  return function Words({ children, dashboard }) {
    return (
      <I18nProvider locale={locale} t={t} american={dashboard ? undefined : american}>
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
  en: dynamic<Props>(() => import('./publicEnUS').then((m) => words('en', m.en, m.americanEn))),
  tr: dynamic<Props>(() => import('./tr').then((m) => words('tr', m.tr))),
  sq: dynamic<Props>(() => import('./sq').then((m) => words('sq', m.sq))),
  lt: dynamic<Props>(() => import('./lt').then((m) => words('lt', m.lt))),
  de: dynamic<Props>(() => import('./de').then((m) => words('de', m.de))),
  fr: dynamic<Props>(() => import('./fr').then((m) => words('fr', m.fr))),
  es: dynamic<Props>(() => import('./publicEsUS').then((m) => words('es', m.es, m.americanEs))),
  it: dynamic<Props>(() => import('./it').then((m) => words('it', m.it))),
  pt: dynamic<Props>(() => import('./pt').then((m) => words('pt', m.pt))),
  lv: dynamic<Props>(() => import('./lv').then((m) => words('lv', m.lv))),
  et: dynamic<Props>(() => import('./et').then((m) => words('et', m.et))),
  cs: dynamic<Props>(() => import('./cs').then((m) => words('cs', m.cs))),
  sk: dynamic<Props>(() => import('./sk').then((m) => words('sk', m.sk))),
  nl: dynamic<Props>(() => import('./nl').then((m) => words('nl', m.nl))),
  ro: dynamic<Props>(() => import('./ro').then((m) => words('ro', m.ro))),
  bg: dynamic<Props>(() => import('./bg').then((m) => words('bg', m.bg))),
  hr: dynamic<Props>(() => import('./hr').then((m) => words('hr', m.hr))),
  sl: dynamic<Props>(() => import('./sl').then((m) => words('sl', m.sl))),
  da: dynamic<Props>(() => import('./da').then((m) => words('da', m.da))),
  sv: dynamic<Props>(() => import('./sv').then((m) => words('sv', m.sv))),
  fi: dynamic<Props>(() => import('./fi').then((m) => words('fi', m.fi))),
  el: dynamic<Props>(() => import('./el').then((m) => words('el', m.el))),
  hu: dynamic<Props>(() => import('./hu').then((m) => words('hu', m.hu))),
};

export function LanguageProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const dashboard = useSelectedLayoutSegment() === 'app';
  const Words = LANGUAGES[dashboard && !DASHBOARD_LOCALES.includes(locale) ? 'en' : locale];
  return <Words dashboard={dashboard}>{children}</Words>;
}
