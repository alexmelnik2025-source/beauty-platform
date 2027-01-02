import type { Locale } from './api';

/** The headings when the salon shows first the times that leave it no gaps. */
export const handyWords = {
  pl: {
    recommended: 'Polecane godziny',
    other: 'Inne godziny',
  },
  en: {
    recommended: 'Suggested times',
    other: 'Other times',
  },
  uk: {
    recommended: 'Рекомендований час',
    other: 'Інший час',
  },
  ru: {
    recommended: 'Рекомендуемое время',
    other: 'Другое время',
  },
  tr: {
    recommended: 'Önerilen saatler',
    other: 'Diğer saatler',
  },
  sq: {
    recommended: 'Oraret e sugjeruara',
    other: 'Orare të tjera',
  },
  lt: {
    recommended: 'Siūlomi laikai',
    other: 'Kiti laikai',
  },
  de: {
    recommended: 'Empfohlene Zeiten',
    other: 'Andere Zeiten',
  },
  fr: {
    recommended: 'Horaires conseillés',
    other: 'Autres horaires',
  },
  es: {
    recommended: 'Horas recomendadas',
    other: 'Otras horas',
  },
  it: {
    recommended: 'Orari consigliati',
    other: 'Altri orari',
  },
  pt: {
    recommended: 'Horários sugeridos',
    other: 'Outros horários',
  },
  lv: {
    recommended: 'Ieteicamie laiki',
    other: 'Citi laiki',
  },
  et: {
    recommended: 'Soovitatud ajad',
    other: 'Muud ajad',
  },
  cs: {
    recommended: 'Doporučené časy',
    other: 'Jiné časy',
  },
  sk: {
    recommended: 'Odporúčané časy',
    other: 'Iné časy',
  },
  nl: {
    recommended: 'Aanbevolen tijden',
    other: 'Andere tijden',
  },
  ro: {
    recommended: 'Ore recomandate',
    other: 'Alte ore',
  },
  bg: {
    recommended: 'Препоръчани часове',
    other: 'Други часове',
  },
  hr: {
    recommended: 'Preporučena vremena',
    other: 'Druga vremena',
  },
  sl: {
    recommended: 'Priporočene ure',
    other: 'Druge ure',
  },
  da: {
    recommended: 'Anbefalede tider',
    other: 'Andre tider',
  },
  sv: {
    recommended: 'Föreslagna tider',
    other: 'Andra tider',
  },
  fi: {
    recommended: 'Suositellut ajat',
    other: 'Muut ajat',
  },
  el: {
    recommended: 'Προτεινόμενες ώρες',
    other: 'Άλλες ώρες',
  },
  hu: {
    recommended: 'Ajánlott időpontok',
    other: 'Más időpontok',
  },
} satisfies Record<Locale, object>;

/** Free times as the salon chose: up to three handy ones apart, the rest below; none is hidden. */
export function handyFirst<T extends { handy?: boolean }>(
  times: readonly T[],
): { recommended: T[]; other: T[] } | null {
  const recommended = times.filter((time) => time.handy).slice(0, 3);
  // Without the mark (the salon did not choose it, or nothing is handy) the list stays as it is.
  if (!recommended.length) return null;
  return { recommended, other: times.filter((time) => !recommended.includes(time)) };
}
