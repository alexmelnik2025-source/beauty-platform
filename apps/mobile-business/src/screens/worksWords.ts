import type { Locale } from '../api';

/** N22: the works of a specialist in "Zdjęcia" → "Specjaliści". */
export const worksWords: Record<Locale, { count: string; none: string }> = {
  pl: { count: 'Prace: {n}', none: 'Brak prac' },
  uk: { count: 'Роботи: {n}', none: 'Робіт немає' },
  ru: { count: 'Работы: {n}', none: 'Работ нет' },
  en: { count: 'Works: {n}', none: 'No works yet' },
  lt: { count: 'Darbai: {n}', none: 'Darbų nėra' },
  de: { count: 'Arbeiten: {n}', none: 'Keine Arbeiten' },
  fr: { count: 'Réalisations : {n}', none: 'Aucune réalisation' },
  es: { count: 'Trabajos: {n}', none: 'Sin trabajos' },
  it: { count: 'Lavori: {n}', none: 'Nessun lavoro' },
  pt: { count: 'Trabalhos: {n}', none: 'Sem trabalhos' },
  lv: { count: 'Darbi: {n}', none: 'Darbu nav' },
  et: { count: 'Tööd: {n}', none: 'Töid pole' },
  cs: { count: 'Práce: {n}', none: 'Žádné práce' },
  sk: { count: 'Práce: {n}', none: 'Žiadne práce' },
  nl: { count: 'Werk: {n}', none: 'Nog geen werk' },
  ro: { count: 'Lucrări: {n}', none: 'Nicio lucrare' },
  bg: { count: 'Работи: {n}', none: 'Няма работи' },
  hr: { count: 'Radovi: {n}', none: 'Nema radova' },
  sl: { count: 'Dela: {n}', none: 'Ni del' },
  da: { count: 'Arbejder: {n}', none: 'Ingen arbejder' },
  sv: { count: 'Arbeten: {n}', none: 'Inga arbeten' },
  fi: { count: 'Työt: {n}', none: 'Ei töitä' },
  el: { count: 'Εργασίες: {n}', none: 'Δεν υπάρχουν εργασίες' },
  hu: { count: 'Munkák: {n}', none: 'Nincsenek munkák' },
};
