import type { Locale } from './api';
import { DICTIONARIES, type Dictionary } from './i18n';
import { pluralForm } from './plural';

export const loyaltyWords = {
  pl: DICTIONARIES.pl.loyalty.editor,
  en: DICTIONARIES.en.loyalty.editor,
  uk: DICTIONARIES.uk.loyalty.editor,
  ru: DICTIONARIES.ru.loyalty.editor,
  lt: DICTIONARIES.lt.loyalty.editor,
  de: DICTIONARIES.de.loyalty.editor,
  fr: DICTIONARIES.fr.loyalty.editor,
  es: DICTIONARIES.es.loyalty.editor,
  it: DICTIONARIES.it.loyalty.editor,
  pt: DICTIONARIES.pt.loyalty.editor,
} satisfies Record<Locale, Dictionary['loyalty']['editor']>;

export const groupHintWithoutRate = {
  pl: 'Usługa może być tylko w jednej grupie. Po odznaczeniu wraca do grupy „Wszystkie pozostałe usługi”.',
  en: 'Each service belongs to one group. Uncheck it to return it to “All other services”.',
  uk: 'Послуга може бути лише в одній групі. Зніміть позначку, щоб повернути її до групи «Усі інші послуги».',
  ru: 'Услуга может быть только в одной группе. Снимите отметку, чтобы вернуть её в группу «Все остальные услуги».',
  lt: 'Paslauga gali būti tik vienoje grupėje. Nužymėta ji grįžta į grupę „Visos kitos paslaugos“.',
  de: 'Eine Leistung kann nur in einer Gruppe sein. Wird sie abgewählt, kehrt sie in die Gruppe „Alle anderen Leistungen“ zurück.',
  fr: 'Une prestation ne peut être que dans un seul groupe. Décochée, elle revient dans « Toutes les autres prestations ».',
  es: 'Cada servicio puede estar solo en un grupo. Al desmarcarlo, vuelve al grupo «Todos los demás servicios».',
  it: 'Un servizio può stare in un solo gruppo. Se lo deseleziona, torna nel gruppo «Tutti gli altri servizi».',
  pt: 'Cada serviço só pode estar num grupo. Ao desmarcar, volta ao grupo «Todos os outros serviços».',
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
