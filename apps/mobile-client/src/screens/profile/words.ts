import type { Locale } from '../../api';

export const profileWords: Record<
  Locale,
  { bonuses: string; favorites: string; settings: string; summary: string; consents: string }
> = {
  pl: {
    bonuses: 'w Twoich salonach',
    favorites: 'salony i produkty',
    settings: 'Ustawienia',
    summary: 'Podsumowanie wizyty e-mailem',
    consents: 'Zgody',
  },
  en: {
    bonuses: 'at your salons',
    favorites: 'salons and products',
    settings: 'Settings',
    summary: 'Visit summary by email',
    consents: 'Consents',
  },
  uk: {
    bonuses: 'у ваших салонах',
    favorites: 'салони й товари',
    settings: 'Налаштування',
    summary: 'Підсумок візиту електронною поштою',
    consents: 'Згоди',
  },
  ru: {
    bonuses: 'в ваших салонах',
    favorites: 'салоны и товары',
    settings: 'Настройки',
    summary: 'Итоги визита по электронной почте',
    consents: 'Согласия',
  },
  tr: {
    bonuses: 'salonlarınızda',
    favorites: 'salonlar ve ürünler',
    settings: 'Ayarlar',
    summary: 'E-postayla ziyaret özeti',
    consents: 'Onaylar',
  },
  sq: {
    bonuses: 'në sallonet tuaja',
    favorites: 'sallone dhe produkte',
    settings: 'Cilësimet',
    summary: 'Përmbledhja e vizitës me email',
    consents: 'Pëlqimet',
  },
};
