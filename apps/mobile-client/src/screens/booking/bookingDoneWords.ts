import type { Locale } from '../../api';

export const bookingDoneWords = {
  pl: {
    share: 'Udostępnij',
    reserved: 'Odłożyliśmy dla Ciebie',
    change: 'Zmień produkty',
  },
  en: {
    share: 'Share',
    reserved: 'Set aside for you',
    change: 'Change products',
  },
  uk: {
    share: 'Поділитися',
    reserved: 'Відклали для вас',
    change: 'Змінити товари',
  },
  ru: {
    share: 'Поделиться',
    reserved: 'Отложили для вас',
    change: 'Изменить товары',
  },
  tr: {
    share: 'Paylaş',
    reserved: 'Sizin için ayırdık',
    change: 'Ürünleri değiştir',
  },
  sq: {
    share: 'Ndaj',
    reserved: 'Lamë mënjanë për ju',
    change: 'Ndrysho produktet',
  },
  lt: {
    share: 'Dalytis',
    reserved: 'Atidėjome Jums',
    change: 'Keisti prekes',
  },
  de: {
    share: 'Teilen',
    reserved: 'Für Sie zurückgelegt',
    change: 'Produkte ändern',
  },
  fr: {
    share: 'Partager',
    reserved: 'Mis de côté pour vous',
    change: 'Modifier les produits',
  },
  es: {
    share: 'Compartir',
    reserved: 'Apartado para usted',
    change: 'Cambiar productos',
  },
  it: {
    share: 'Condividi',
    reserved: 'Messo da parte per Lei',
    change: 'Modifica prodotti',
  },
  pt: {
    share: 'Partilhar',
    reserved: 'Reservado para si',
    change: 'Alterar produtos',
  },
} satisfies Record<Locale, Record<'share' | 'reserved' | 'change', string>>;
