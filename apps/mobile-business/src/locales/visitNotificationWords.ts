import type { Locale } from '../api';

export const visitNotificationWords = {
  pl: {
    skipConfirmation: 'Nie wysyłaj potwierdzenia',
    reminders: 'Przypomnienia pozostają włączone zgodnie z ustawieniami salonu.',
  },
  uk: {
    skipConfirmation: 'Не надсилати підтвердження',
    reminders: 'Нагадування залишаються ввімкненими згідно з налаштуваннями салону.',
  },
  ru: {
    skipConfirmation: 'Не отправлять подтверждение',
    reminders: 'Напоминания остаются включёнными по настройкам салона.',
  },
  en: {
    skipConfirmation: 'Don’t send confirmation',
    reminders: 'Reminders stay on according to the salon’s settings.',
  },
  lt: {
    skipConfirmation: 'Nesiųsti patvirtinimo',
    reminders: 'Priminimai lieka įjungti pagal salono nustatymus.',
  },
  de: {
    skipConfirmation: 'Keine Bestätigung senden',
    reminders: 'Erinnerungen bleiben gemäß den Saloneinstellungen aktiviert.',
  },
  fr: {
    skipConfirmation: 'Ne pas envoyer de confirmation',
    reminders: 'Les rappels restent activés selon les réglages du salon.',
  },
  es: {
    skipConfirmation: 'No enviar confirmación',
    reminders: 'Los recordatorios siguen activos según los ajustes del salón.',
  },
  it: {
    skipConfirmation: 'Non inviare la conferma',
    reminders: 'I promemoria restano attivi secondo le impostazioni del salone.',
  },
  pt: {
    skipConfirmation: 'Não enviar confirmação',
    reminders: 'Os lembretes continuam ativos de acordo com as definições do salão.',
  },
  lv: {
    skipConfirmation: 'Nesūtīt apstiprinājumu',
    reminders: 'Atgādinājumi paliek ieslēgti atbilstoši salona iestatījumiem.',
  },
  et: {
    skipConfirmation: 'Ära saada kinnitust',
    reminders: 'Meeldetuletused jäävad salongi seadete järgi sisse.',
  },
  cs: {
    skipConfirmation: 'Neodesílat potvrzení',
    reminders: 'Připomínky zůstávají zapnuté podle nastavení salonu.',
  },
  sk: {
    skipConfirmation: 'Neodosielať potvrdenie',
    reminders: 'Pripomienky zostávajú zapnuté podľa nastavení salónu.',
  },
  nl: {
    skipConfirmation: 'Geen bevestiging sturen',
    reminders: 'Herinneringen blijven aan volgens de instellingen van de salon.',
  },
  ro: {
    skipConfirmation: 'Nu trimite confirmarea',
    reminders: 'Mementourile rămân active conform setărilor salonului.',
  },
  bg: {
    skipConfirmation: 'Не изпращай потвърждение',
    reminders: 'Напомнянията остават включени според настройките на салона.',
  },
  hr: {
    skipConfirmation: 'Ne šalji potvrdu',
    reminders: 'Podsjetnici ostaju uključeni prema postavkama salona.',
  },
  sl: {
    skipConfirmation: 'Ne pošlji potrditve',
    reminders: 'Opomniki ostanejo vklopljeni glede na nastavitve salona.',
  },
  da: {
    skipConfirmation: 'Send ikke bekræftelse',
    reminders: 'Påmindelser er fortsat slået til i henhold til salonens indstillinger.',
  },
  sv: {
    skipConfirmation: 'Skicka ingen bekräftelse',
    reminders: 'Påminnelser är fortfarande aktiverade enligt salongens inställningar.',
  },
  fi: {
    skipConfirmation: 'Älä lähetä vahvistusta',
    reminders: 'Muistutukset pysyvät käytössä salongin asetusten mukaisesti.',
  },
  el: {
    skipConfirmation: 'Να μη σταλεί επιβεβαίωση',
    reminders: 'Οι υπενθυμίσεις παραμένουν ενεργές σύμφωνα με τις ρυθμίσεις του σαλονιού.',
  },
  hu: {
    skipConfirmation: 'Ne küldjön visszaigazolást',
    reminders: 'Az emlékeztetők a szalon beállításai szerint bekapcsolva maradnak.',
  },
} satisfies Record<Locale, { skipConfirmation: string; reminders: string }>;
