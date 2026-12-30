import type { Locale } from './api';
import { DICTIONARIES, type Dictionary } from './i18n';
import { pluralForm } from './plural';

export const loyaltyWords = {
  pl: DICTIONARIES.pl.loyalty.editor,
  en: DICTIONARIES.en.loyalty.editor,
  uk: DICTIONARIES.uk.loyalty.editor,
  ru: DICTIONARIES.ru.loyalty.editor,
} satisfies Record<Locale, Dictionary['loyalty']['editor']>;

export const groupHintWithoutRate = {
  pl: 'Usługa może być tylko w jednej grupie. Po odznaczeniu wraca do grupy „Wszystkie pozostałe usługi”.',
  en: 'Each service belongs to one group. Uncheck it to return it to “All other services”.',
  uk: 'Послуга може бути лише в одній групі. Зніміть позначку, щоб повернути її до групи «Усі інші послуги».',
  ru: 'Услуга может быть только в одной группе. Снимите отметку, чтобы вернуть её в группу «Все остальные услуги».',
} satisfies Record<Locale, string>;

export function loyaltyCount(
  locale: Locale,
  key: keyof Dictionary['loyalty']['counts'],
  n: number,
) {
  const form = pluralForm(locale, n);
  const words = DICTIONARIES[locale].loyalty.counts[key];
  return n + ' ' + words[form === 'one' || form === 'few' ? form : 'other'];
}
