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
  it: ['La mia posizione', 'Cerca saloni e servizi', 'Più apprezzati'],
  pt: ['A minha localização', 'Procurar salões e serviços', 'Mais bem avaliados'],
  lv: ['Mana atrašanās vieta', 'Meklēt salonus un pakalpojumus', 'Augstāk vērtētie'],
  et: ['Minu asukoht', 'Otsi salonge ja teenuseid', 'Parima hinnanguga'],
  cs: ['Moje poloha', 'Hledat salony a služby', 'Nejlépe hodnocené'],
  sk: ['Moja poloha', 'Hľadať salóny a služby', 'Najlepšie hodnotené'],
  nl: ['Mijn locatie', 'Salons en behandelingen zoeken', 'Best beoordeeld'],
  ro: ['Locația mea', 'Caută saloane și servicii', 'Cele mai apreciate'],
  bg: ['Моето местоположение', 'Търсене на салони и услуги', 'С най-висока оценка'],
  hr: ['Moja lokacija', 'Traži salone i usluge', 'Najbolje ocijenjeni'],
  sl: ['Moja lokacija', 'Poišči salone in storitve', 'Najbolje ocenjeni'],
  da: ['Min placering', 'Søg saloner og behandlinger', 'Bedst bedømt'],
  sv: ['Min plats', 'Sök salonger och tjänster', 'Högst betyg'],
  fi: ['Oma sijainti', 'Hae salonkeja ja palveluja', 'Parhaat arviot'],
  el: ['Η τοποθεσία μου', 'Σαλόνια και υπηρεσίες', 'Κορυφαία σε κριτικές'],
  hu: ['Saját helyzetem', 'Szalon vagy szolgáltatás keresése', 'Legjobbra értékelt'],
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
    lv: ['atsauksme', 'atsauksmes', 'atsauksmes'],
    et: ['arvustus', 'arvustust', 'arvustust'],
    cs: ['recenze', 'recenze', 'recenzí'],
    sk: ['recenzia', 'recenzie', 'recenzií'],
    nl: ['review', 'reviews', 'reviews'],
    ro: ['recenzie', 'recenzii', 'de recenzii'],
    bg: ['отзив', 'отзива', 'отзива'],
    hr: ['recenzija', 'recenzije', 'recenzija'],
    sl: ['mnenje', 'mn.', 'mnenj'],
    da: ['anmeldelse', 'anmeldelser', 'anmeldelser'],
    sv: ['omdöme', 'omdömen', 'omdömen'],
    fi: ['arvostelu', 'arvostelua', 'arvostelua'],
    el: ['κριτική', 'κριτικές', 'κριτικές'],
    hu: ['vélemény', 'vélemény', 'vélemény'],
  }[locale];
  const plural = pluralForm(locale, count);
  return count + ' ' + forms[plural === 'one' ? 0 : plural === 'few' ? 1 : 2];
}
