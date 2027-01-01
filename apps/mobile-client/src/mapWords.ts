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
} satisfies Record<Locale, [string, string, string, string]>;

export function mapWords(locale: Locale) {
  const [zoomIn, zoomOut, locate, here] = labels[locale];
  return { zoomIn, zoomOut, locate, here };
}
