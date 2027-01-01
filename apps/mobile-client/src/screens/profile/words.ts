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
  lt: {
    favorites: 'salonai ir prekės',
    settings: 'Nustatymai',
    summary: 'Vizito santrauka el. paštu',
    consents: 'Sutikimai',
  },
  de: {
    favorites: 'Salons und Produkte',
    settings: 'Einstellungen',
    summary: 'Terminübersicht per E-Mail',
    consents: 'Einwilligungen',
  },
  fr: {
    favorites: 'salons et produits',
    settings: 'Réglages',
    summary: 'Résumé du rendez-vous par e-mail',
    consents: 'Consentements',
  },
  es: {
    favorites: 'salones y productos',
    settings: 'Ajustes',
    summary: 'Resumen de la cita por correo',
    consents: 'Consentimientos',
  },
  it: {
    favorites: 'saloni e prodotti',
    settings: 'Impostazioni',
    summary: 'Riepilogo dell’appuntamento via e-mail',
    consents: 'Consensi',
  },
  pt: {
    favorites: 'salões e produtos',
    settings: 'Definições',
    summary: 'Resumo da marcação por e-mail',
    consents: 'Consentimentos',
  },
};
