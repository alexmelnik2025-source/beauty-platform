import type { Locale } from '../api';

export const staffLinkWords: Record<
  Locale,
  { link: string; goal: string; visits: string; conflict: string }
> = {
  pl: {
    goal: 'Mój cel',
    link: 'Połącz z moim kontem',
    visits: 'Moje wizyty',
    conflict: 'Profil lub konto jest już zajęte.',
  },
  en: {
    goal: 'My goal',
    link: 'Link to my account',
    visits: 'My visits',
    conflict: 'The profile or account is already in use.',
  },
  uk: {
    goal: 'Моя ціль',
    link: 'Пов’язати з моїм акаунтом',
    visits: 'Мої візити',
    conflict: 'Профіль або акаунт уже зайнятий.',
  },
  ru: {
    goal: 'Моя цель',
    link: 'Связать с моим аккаунтом',
    visits: 'Мои визиты',
    conflict: 'Профиль или аккаунт уже занят.',
  },
  de: {
    goal: 'Mein Ziel',
    link: 'Mit meinem Konto verknüpfen',
    visits: 'Meine Termine',
    conflict: 'Das Profil oder Konto ist bereits vergeben.',
  },
  es: {
    goal: 'Mi objetivo',
    link: 'Vincular a mi cuenta',
    visits: 'Mis citas',
    conflict: 'El perfil o la cuenta ya están en uso.',
  },
  fr: {
    goal: 'Mon objectif',
    link: 'Associer à mon compte',
    visits: 'Mes rendez-vous',
    conflict: 'Le profil ou le compte est déjà utilisé.',
  },
  it: {
    goal: 'Il mio obiettivo',
    link: 'Collega al mio account',
    visits: 'I miei appuntamenti',
    conflict: 'Il profilo o l’account è già in uso.',
  },
  lt: {
    goal: 'Mano tikslas',
    link: 'Susieti su mano paskyra',
    visits: 'Mano vizitai',
    conflict: 'Profilis arba paskyra jau naudojama.',
  },
  pt: {
    goal: 'A minha meta',
    link: 'Associar à minha conta',
    visits: 'As minhas marcações',
    conflict: 'O perfil ou a conta já está em uso.',
  },
  lv: {
    goal: 'Mans mērķis',
    link: 'Saistīt ar manu kontu',
    visits: 'Manas vizītes',
    conflict: 'Profils vai konts jau tiek izmantots.',
  },
  et: {
    goal: 'Minu eesmärk',
    link: 'Seo minu kontoga',
    visits: 'Minu visiidid',
    conflict: 'Profiil või konto on juba kasutusel.',
  },
  cs: {
    goal: 'Můj cíl',
    link: 'Propojit s mým účtem',
    visits: 'Moje návštěvy',
    conflict: 'Profil nebo účet se již používá.',
  },
  sk: {
    goal: 'Môj cieľ',
    link: 'Prepojiť s mojím účtom',
    visits: 'Moje návštevy',
    conflict: 'Profil alebo účet sa už používa.',
  },
  nl: {
    goal: 'Mijn doel',
    link: 'Aan mijn account koppelen',
    visits: 'Mijn afspraken',
    conflict: 'Het profiel of account is al in gebruik.',
  },
  ro: {
    goal: 'Obiectivul meu',
    link: 'Asociază cu contul meu',
    visits: 'Programările mele',
    conflict: 'Profilul sau contul este deja folosit.',
  },
  bg: {
    goal: 'Моята цел',
    link: 'Свържи с моя акаунт',
    visits: 'Моите посещения',
    conflict: 'Профилът или акаунтът вече се използва.',
  },
  hr: {
    goal: 'Moj cilj',
    link: 'Poveži s mojim računom',
    visits: 'Moji termini',
    conflict: 'Profil ili račun već je u upotrebi.',
  },
  sl: {
    goal: 'Moj cilj',
    link: 'Poveži z mojim računom',
    visits: 'Moji termini',
    conflict: 'Profil ali račun je že v uporabi.',
  },
  da: {
    goal: 'Mit mål',
    link: 'Knyt til min konto',
    visits: 'Mine aftaler',
    conflict: 'Profilen eller kontoen er allerede i brug.',
  },
  sv: {
    goal: 'Mitt mål',
    link: 'Koppla till mitt konto',
    visits: 'Mina besök',
    conflict: 'Profilen eller kontot används redan.',
  },
  fi: {
    goal: 'Oma tavoitteeni',
    link: 'Yhdistä tiliini',
    visits: 'Omat käynnit',
    conflict: 'Profiili tai tili on jo käytössä.',
  },
  el: {
    goal: 'Ο στόχος μου',
    link: 'Σύνδεση με τον λογαριασμό μου',
    visits: 'Τα ραντεβού μου',
    conflict: 'Το προφίλ ή ο λογαριασμός χρησιμοποιείται ήδη.',
  },
  hu: {
    goal: 'Célom',
    link: 'Csatolás a fiókomhoz',
    visits: 'Időpontjaim',
    conflict: 'A profil vagy a fiók már használatban van.',
  },
};
