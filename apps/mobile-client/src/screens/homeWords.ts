import type { Locale } from '../api';
import { pluralForm } from '../plural';

const copy = {
  pl: ['Moja lokalizacja', 'Szukaj salonów i usług', 'Najlepsze według opinii'],
  en: ['My location', 'Search salons and services', 'Top rated'],
  uk: ['Моє місцезнаходження', 'Пошук салонів і послуг', 'Найкращі за відгуками'],
  ru: ['Моё местоположение', 'Поиск салонов и услуг', 'Лучшие по отзывам'],
  tr: ['Konumum', 'Salon ve hizmet ara', 'En yüksek puanlılar'],
  sq: ['Vendndodhja ime', 'Kërko sallone dhe shërbime', 'Më të vlerësuarat'],
  lt: ['Mano vieta', 'Ieškoti salonų ir paslaugų', 'Geriausiai įvertinti'],
  de: ['Mein Standort', 'Salons und Leistungen suchen', 'Am besten bewertet'],
  fr: ['Ma position', 'Chercher salons et prestations', 'Les mieux notés'],
  es: ['Mi ubicación', 'Buscar salones y servicios', 'Mejor valorados'],
  it: ['La mia posizione', 'Cerca saloni e servizi', 'I più votati'],
  pt: ['A minha localização', 'Procurar salões e serviços', 'Mais bem avaliados'],
} satisfies Record<Locale, [string, string, string]>;

export function homeWords(locale: Locale) {
  const [location, search, best] = copy[locale];
  return { location, search, best };
}

export function reviewCount(locale: Locale, count: number) {
  if (!Number.isSafeInteger(count) || count < 0) return '';
  const forms = {
    pl: ['opinia', 'opinie', 'opinii'],
    en: ['review', 'reviews', 'reviews'],
    uk: ['відгук', 'відгуки', 'відгуків'],
    ru: ['отзыв', 'отзыва', 'отзывов'],
    tr: ['yorum', 'yorum', 'yorum'],
    sq: ['vlerësim', 'vlerësime', 'vlerësime'],
    lt: ['atsiliepimas', 'atsiliepimai', 'atsiliepimų'],
    de: ['Bewertung', 'Bewertungen', 'Bewertungen'],
    fr: ['avis', 'avis', 'avis'],
    es: ['opinión', 'opiniones', 'opiniones'],
    it: ['recensione', 'recensioni', 'recensioni'],
    pt: ['avaliação', 'avaliações', 'avaliações'],
  }[locale];
  const plural = pluralForm(locale, count);
  return count + ' ' + forms[plural === 'one' ? 0 : plural === 'few' ? 1 : 2];
}
