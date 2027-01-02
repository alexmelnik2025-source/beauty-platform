import { de } from './de';
import { en } from './en';
import { es } from './es';
import { fr } from './fr';
import { it } from './it';
import type { Locale } from './languages';
import { lt } from './lt';
import { pl, type Dict } from './pl';
import { pt } from './pt';
import { lv } from './lv';
import { et } from './et';
import { cs } from './cs';
import { sk } from './sk';
import { nl } from './nl';
import { ro } from './ro';
import { bg } from './bg';
import { hr } from './hr';
import { sl } from './sl';
import { da } from './da';
import { sv } from './sv';
import { fi } from './fi';
import { el } from './el';
import { hu } from './hu';
import { ru } from './ru';
import { sq } from './sq';
import { tr } from './tr';
import { uk } from './uk';

export * from './languages';

/**
 * The texts of every language: only for the server (page titles) and the tests. Code that runs in
 * the browser imports ./languages instead and takes the texts from useI18n(); otherwise every page
 * would load all the languages (checked by e2e/language-chunks.spec.ts).
 */
export const DICTIONARIES: Record<Locale, Dict> = {
  pl,
  uk,
  ru,
  en,
  tr,
  sq,
  lt,
  de,
  fr,
  es,
  it,
  pt,
  lv,
  et,
  cs,
  sk,
  nl,
  ro,
  bg,
  hr,
  sl,
  da,
  sv,
  fi,
  el,
  hu,
};
