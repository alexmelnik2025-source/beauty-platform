import type { Locale } from './api';

const labels = {
  pl: ['Przybliż mapę', 'Oddal mapę', 'Pokaż, gdzie jestem', 'Tu jesteś'],
  en: ['Zoom in', 'Zoom out', 'Show where I am', 'You are here'],
  uk: ['Наблизити мапу', 'Віддалити мапу', 'Показати, де я', 'Ви тут'],
  ru: ['Приблизить карту', 'Отдалить карту', 'Показать, где я', 'Вы здесь'],
  tr: ['Haritayı yakınlaştır', 'Haritayı uzaklaştır', 'Konumumu göster', 'Buradasınız'],
  sq: ['Zmadho hartën', 'Zvogëlo hartën', 'Trego ku jam', 'Jeni këtu'],
  lt: ['Priartinti žemėlapį', 'Atitolinti žemėlapį', 'Rodyti, kur esu', 'Jūs esate čia'],
  de: ['Karte vergrößern', 'Karte verkleinern', 'Meinen Standort zeigen', 'Sie sind hier'],
  fr: ['Zoomer sur la carte', 'Dézoomer la carte', 'Afficher ma position', 'Vous êtes ici'],
  es: ['Acercar el mapa', 'Alejar el mapa', 'Mostrar dónde estoy', 'Está aquí'],
  it: ['Ingrandisci mappa', 'Riduci mappa', 'Mostra dove sono', 'Lei è qui'],
  pt: ['Aproximar o mapa', 'Afastar o mapa', 'Mostrar onde estou', 'Está aqui'],
  lv: ['Tuvināt karti', 'Tālināt karti', 'Rādīt, kur esmu', 'Jūs esat šeit'],
  et: ['Suurenda kaarti', 'Vähenda kaarti', 'Näita minu asukohta', 'Olete siin'],
  cs: ['Přiblížit mapu', 'Oddálit mapu', 'Ukázat, kde jsem', 'Tady jste'],
  sk: ['Priblížiť mapu', 'Oddialiť mapu', 'Ukázať, kde som', 'Tu ste'],
  nl: ['Inzoomen', 'Uitzoomen', 'Mijn locatie tonen', 'Je bent hier'],
  ro: ['Mărește harta', 'Micșorează harta', 'Arată unde sunt', 'Sunteți aici'],
  bg: ['Увеличаване на картата', 'Намаляване на картата', 'Покажи къде съм', 'Вие сте тук'],
  hr: ['Povećaj kartu', 'Smanji kartu', 'Pokaži gdje sam', 'Ovdje ste'],
  sl: ['Povečaj zemljevid', 'Pomanjšaj zemljevid', 'Pokaži mojo lokacijo', 'Tukaj ste'],
  da: ['Zoom ind', 'Zoom ud', 'Vis, hvor jeg er', 'Du er her'],
  sv: ['Zooma in kartan', 'Zooma ut kartan', 'Visa var jag är', 'Du är här'],
  fi: ['Lähennä karttaa', 'Loitonna karttaa', 'Näytä sijaintini', 'Olet tässä'],
  el: ['Μεγέθυνση χάρτη', 'Σμίκρυνση χάρτη', 'Εμφάνιση θέσης μου', 'Είστε εδώ'],
  hu: ['Nagyítás', 'Kicsinyítés', 'Mutassa, hol vagyok', 'Ön itt van'],
} satisfies Record<Locale, [string, string, string, string]>;

export function mapWords(locale: Locale) {
  const [zoomIn, zoomOut, locate, here] = labels[locale];
  return { zoomIn, zoomOut, locate, here };
}
