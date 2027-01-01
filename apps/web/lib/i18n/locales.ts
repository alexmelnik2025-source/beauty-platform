import { de } from './de';
import { en } from './en';
import { es } from './es';
import { fr } from './fr';
import { it } from './it';
import type { Locale } from './languages';
import { lt } from './lt';
import { pl, type Dict } from './pl';
import { pt } from './pt';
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
};
