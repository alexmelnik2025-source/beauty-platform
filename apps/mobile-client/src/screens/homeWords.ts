import type { Locale } from '../api';
import { pluralForm } from '../plural';

const copy = {
  pl: [
    'Moja lokalizacja',
    'Szukaj salonów i usług',
    'Najlepsze według opinii',
    'Kosmetyki z salonów',
  ],
  en: ['My location', 'Search salons and services', 'Top rated', 'Salon cosmetics'],
  uk: [
    'Моє місцезнаходження',
    'Пошук салонів і послуг',
    'Найкращі за відгуками',
    'Косметика із салонів',
  ],
  ru: ['Моё местоположение', 'Поиск салонов и услуг', 'Лучшие по отзывам', 'Косметика из салонов'],
  tr: ['Konumum', 'Salon ve hizmet ara', 'En yüksek puanlılar', 'Salon kozmetikleri'],
  sq: [
    'Vendndodhja ime',
    'Kërko sallone dhe shërbime',
    'Më të vlerësuarat',
    'Kozmetikë nga sallonet',
  ],
} satisfies Record<Locale, [string, string, string, string]>;

export function homeWords(locale: Locale) {
  const [location, search, best, cosmetics] = copy[locale];
  return { location, search, best, cosmetics };
}

export function reviewCount(locale: Locale, count: number) {
  const forms = {
    pl: ['opinia', 'opinie', 'opinii'],
    en: ['review', 'reviews', 'reviews'],
    uk: ['відгук', 'відгуки', 'відгуків'],
    ru: ['отзыв', 'отзыва', 'отзывов'],
    tr: ['yorum', 'yorum', 'yorum'],
    sq: ['vlerësim', 'vlerësime', 'vlerësime'],
  }[locale];
  const plural = pluralForm(locale, count);
  return count + ' ' + forms[plural === 'one' ? 0 : plural === 'few' ? 1 : 2];
}
