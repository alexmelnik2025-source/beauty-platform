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
} satisfies Record<Locale, Record<'share' | 'reserved' | 'change', string>>;
