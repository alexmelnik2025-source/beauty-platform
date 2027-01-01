import type { Locale } from '../../api';

const labels = {
  pl: [
    'Lokalizacja',
    'zmień',
    'W pobliżu mnie',
    'Inne miasto lub dzielnica',
    'Ostatnie',
    'Zamknij',
  ],
  en: ['Location', 'change', 'Near me', 'Another city or district', 'Recent', 'Close'],
  uk: ['Місце', 'змінити', 'Поруч зі мною', 'Інше місто або район', 'Останні', 'Закрити'],
  ru: ['Место', 'изменить', 'Рядом со мной', 'Другой город или район', 'Недавние', 'Закрыть'],
  tr: ['Konum', 'değiştir', 'Yakınımda', 'Başka şehir veya ilçe', 'Son yerler', 'Kapat'],
  sq: ['Vendndodhja', 'ndrysho', 'Pranë meje', 'Qytet ose lagje tjetër', 'Të fundit', 'Mbyll'],
  lt: [
    'Vieta',
    'keisti',
    'Netoli manęs',
    'Kitas miestas ar rajonas',
    'Neseniai naudoti',
    'Uždaryti',
  ],
  de: [
    'Standort',
    'ändern',
    'In meiner Nähe',
    'Andere Stadt oder Stadtteil',
    'Zuletzt gewählt',
    'Schließen',
  ],
  fr: ['Lieu', 'modifier', 'Près de moi', 'Autre ville ou quartier', 'Récents', 'Fermer'],
  es: ['Ubicación', 'cambiar', 'Cerca de mí', 'Otra ciudad o barrio', 'Recientes', 'Cerrar'],
  it: ['Posizione', 'cambia', 'Vicino a me', 'Altra città o quartiere', 'Recenti', 'Chiudi'],
  pt: ['Localização', 'alterar', 'Perto de mim', 'Outra cidade ou bairro', 'Recentes', 'Fechar'],
  lv: ['Vieta', 'mainīt', 'Man tuvumā', 'Cita pilsēta vai rajons', 'Nesenās', 'Aizvērt'],
  et: ['Asukoht', 'muuda', 'Minu lähedal', 'Muu linn või linnaosa', 'Viimased', 'Sulge'],
  cs: ['Poloha', 'změnit', 'V mém okolí', 'Jiné město nebo čtvrť', 'Nedávné', 'Zavřít'],
  sk: ['Poloha', 'zmeniť', 'V mojom okolí', 'Iné mesto alebo časť mesta', 'Naposledy', 'Zavrieť'],
  nl: ['Locatie', 'wijzigen', 'Bij mij in de buurt', 'Andere plaats of wijk', 'Recent', 'Sluiten'],
  ro: ['Locație', 'schimbă', 'Aproape de mine', 'Alt oraș sau cartier', 'Recente', 'Închide'],
  bg: [
    'Местоположение',
    'промяна',
    'Близо до мен',
    'Друг град или квартал',
    'Последни',
    'Затваряне',
  ],
  hr: ['Lokacija', 'promijeni', 'U mojoj blizini', 'Drugi grad ili četvrt', 'Nedavno', 'Zatvori'],
  sl: ['Lokacija', 'spremeni', 'V moji bližini', 'Drug kraj ali četrt', 'Nedavno', 'Zapri'],
  da: ['Placering', 'skift', 'Nær mig', 'Anden by eller bydel', 'Seneste', 'Luk'],
  sv: ['Plats', 'ändra', 'Nära mig', 'Annan ort eller stadsdel', 'Senaste', 'Stäng'],
  fi: [
    'Sijainti',
    'vaihda',
    'Lähellä minua',
    'Muu kaupunki tai kaupunginosa',
    'Viimeisimmät',
    'Sulje',
  ],
  el: ['Τοποθεσία', 'αλλαγή', 'Κοντά μου', 'Άλλη πόλη ή περιοχή', 'Πρόσφατα', 'Κλείσιμο'],
  hu: ['Hely', 'módosítás', 'A közelemben', 'Másik város vagy városrész', 'Legutóbbi', 'Bezárás'],
} satisfies Record<Locale, [string, string, string, string, string, string]>;

export function placeWords(locale: Locale) {
  const [location, change, near, search, recent, close] = labels[locale];
  return { location, change, near, search, recent, close };
}
