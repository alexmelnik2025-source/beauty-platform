import type { Metadata } from 'next';
import { DICTIONARIES, isLocale, type Locale } from './i18n/locales';

/**
 * `generateMetadata` of a page with only its own name in the browser tab ("New account · GESTALT"),
 * in the page's language. Server only, like ./i18n/locales: the pages themselves run in the browser.
 */
export function pageTitle(pick: (t: (typeof DICTIONARIES)[Locale]) => string) {
  return async ({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> => {
    const { locale } = await params;
    return { title: pick(DICTIONARIES[isLocale(locale) ? locale : 'pl']) };
  };
}
