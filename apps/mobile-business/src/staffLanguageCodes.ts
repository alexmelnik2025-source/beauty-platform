import type { Locale } from './api';
import { pickLocale } from './i18n';
import { SPOKEN, type SpokenLanguage } from './profile';

const words = {
  pl: {
    speaks: 'Mówi',
    pl: 'polski',
    uk: 'ukraiński',
    ru: 'rosyjski',
    be: 'białoruski',
    en: 'angielski',
  },
  uk: {
    speaks: 'Розмовляє',
    pl: 'польською',
    uk: 'українською',
    ru: 'російською',
    be: 'білоруською',
    en: 'англійською',
  },
  ru: {
    speaks: 'Говорит',
    pl: 'по-польски',
    uk: 'по-украински',
    ru: 'по-русски',
    be: 'по-белорусски',
    en: 'по-английски',
  },
  en: {
    speaks: 'Speaks',
    pl: 'Polish',
    uk: 'Ukrainian',
    ru: 'Russian',
    be: 'Belarusian',
    en: 'English',
  },
} satisfies Record<Locale, Record<SpokenLanguage | 'speaks', string>>;

export function staffLanguageCodes(languages: readonly string[], locale: Locale) {
  if (!Array.isArray(languages)) return null;
  const selected = SPOKEN.filter(({ code }) => languages.includes(code));
  if (!selected.length) return null;
  const names = words[pickLocale(locale)];
  return {
    text: selected
      .map(({ code }) => (code === 'uk' ? 'UA' : code === 'be' ? 'BY' : code.toUpperCase()))
      .join(' '),
    label: names.speaks + ': ' + selected.map(({ code }) => names[code]).join(', '),
  };
}
