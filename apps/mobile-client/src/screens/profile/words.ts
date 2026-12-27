import type { Locale } from '../../api';

export const profileWords: Record<
  Locale,
  { favorites: string; settings: string; summary: string; consents: string }
> = {
  pl: {
    favorites: 'salony i produkty',
    settings: 'Ustawienia',
    summary: 'Podsumowanie wizyty e-mailem',
    consents: 'Zgody',
  },
  en: {
    favorites: 'salons and products',
    settings: 'Settings',
    summary: 'Visit summary by email',
    consents: 'Consent',
  },
  uk: {
    favorites: 'салони й товари',
    settings: 'Налаштування',
    summary: 'Підсумок візиту електронною поштою',
    consents: 'Згоди',
  },
  ru: {
    favorites: 'салоны и товары',
    settings: 'Настройки',
    summary: 'Итоги визита по электронной почте',
    consents: 'Согласия',
  },
  tr: {
    favorites: 'salonlar ve ürünler',
    settings: 'Ayarlar',
    summary: 'E-postayla ziyaret özeti',
    consents: 'Onaylar',
  },
  sq: {
    favorites: 'sallone dhe produkte',
    settings: 'Cilësimet',
    summary: 'Përmbledhja e vizitës me email',
    consents: 'Pëlqimet',
  },
};
