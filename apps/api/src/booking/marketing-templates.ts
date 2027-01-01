import type { Locale } from '../generated/prisma/client';
import { LOCALE_TAGS } from './booking-templates';
import { marketingText } from './rebook-reminder';

const words = {
  pl: {
    greeting: 'Wszystkiego najlepszego!',
    soon: 'Zbliżają się Twoje urodziny!',
    gift: 'Twój prezent urodzinowy',
    show: 'Pokaż kod podczas wizyty',
    until: 'Ważny do',
    missed: 'Dawno Cię nie było',
    invite: 'Zapraszamy na kolejną wizytę!',
  },
  en: {
    greeting: 'Happy birthday!',
    soon: 'Your birthday is coming up!',
    gift: 'Your birthday discount',
    show: 'Show this code at your visit',
    until: 'Valid through',
    missed: 'We miss you',
    invite: 'We’d love to see you again!',
  },
  uk: {
    greeting: 'З днем народження!',
    soon: 'Скоро ваш день народження!',
    gift: 'Ваша святкова знижка',
    show: 'Покажіть код під час візиту',
    until: 'Діє до',
    missed: 'Давно не бачились',
    invite: 'Запрошуємо вас на наступний візит!',
  },
  ru: {
    greeting: 'С днём рождения!',
    soon: 'Скоро ваш день рождения!',
    gift: 'Ваша праздничная скидка',
    show: 'Покажите код во время визита',
    until: 'Действует до',
    missed: 'Давно не виделись',
    invite: 'Приглашаем вас на следующий визит!',
  },
  sq: {
    greeting: 'Gëzuar ditëlindjen!',
    soon: 'Ditëlindja juaj po afron!',
    gift: 'Zbritja juaj e ditëlindjes',
    show: 'Tregojeni kodin gjatë vizitës',
    until: 'Vlen deri më',
    missed: 'Ka kohë që nuk jemi parë',
    invite: 'Ju mirëpresim për një vizitë tjetër!',
  },
  tr: {
    greeting: 'Doğum gününüz kutlu olsun!',
    soon: 'Doğum gününüz yaklaşıyor!',
    gift: 'Doğum günü indiriminiz',
    show: 'Randevunuzda bu kodu gösterin',
    until: 'Son geçerlilik tarihi',
    missed: 'Sizi özledik',
    invite: 'Sizi tekrar salonumuza bekleriz!',
  },
  lt: {
    greeting: 'Su gimtadieniu!',
    soon: 'Artėja Jūsų gimtadienis!',
    gift: 'Jūsų gimtadienio nuolaida',
    show: 'Parodykite kodą vizito metu',
    until: 'Galioja iki',
    missed: 'Seniai nesimatėme',
    invite: 'Kviečiame į kitą vizitą!',
  },
  de: {
    greeting: 'Alles Gute zum Geburtstag!',
    soon: 'Ihr Geburtstag steht bevor!',
    gift: 'Ihr Geburtstagsrabatt',
    show: 'Zeigen Sie diesen Code bei Ihrem Termin',
    until: 'Gültig bis',
    missed: 'Wir haben Sie lange nicht gesehen',
    invite: 'Wir freuen uns auf Ihren nächsten Besuch!',
  },
  fr: {
    greeting: 'Joyeux anniversaire\u00a0!',
    soon: 'Votre anniversaire approche\u00a0!',
    gift: 'Votre réduction d’anniversaire\u00a0',
    show: 'Présentez ce code lors de votre rendez-vous\u00a0',
    until: 'Valable jusqu’au\u00a0',
    missed: 'Cela fait longtemps\u00a0!',
    invite: 'Nous serions ravis de vous revoir\u00a0!',
  },
  es: {
    greeting: '¡Feliz cumpleaños!',
    soon: '¡Se acerca su cumpleaños!',
    gift: 'Su descuento de cumpleaños',
    show: 'Muestre este código en su cita',
    until: 'Válido hasta',
    missed: 'Hace tiempo que no le vemos',
    invite: '¡Le esperamos en su próxima visita!',
  },
  it: {
    greeting: 'Buon compleanno!',
    soon: 'Il Suo compleanno si avvicina!',
    gift: 'Il Suo sconto di compleanno',
    show: 'Mostri questo codice all’appuntamento',
    until: 'Scadenza',
    missed: 'È da tempo che non ci vediamo',
    invite: 'La aspettiamo per la prossima visita!',
  },
  pt: {
    greeting: 'Feliz aniversário!',
    soon: 'O seu aniversário está a chegar!',
    gift: 'O seu desconto de aniversário',
    show: 'Mostre este código na sua visita',
    until: 'Válido até',
    missed: 'Há muito que não nos vemos',
    invite: 'Esperamos por si numa próxima visita!',
  },
} as const;

export function birthdayCouponName(locale: Locale) {
  return words[locale].gift;
}

// The inclusive date is already in the salon's calendar. Keep it independent of the server zone.
function couponDate(locale: Locale, validThrough: string) {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    dateStyle: 'long',
  })
    .format(new Date(validThrough))
    .replace(/\.$/, '');
}

export function marketingEmail(
  locale: Locale,
  salon: string,
  book: string,
  unsubscribe: string,
  /** `early`: the birthday gift goes before the birthday, so it does not say "Happy birthday". */
  offer: { percent: number; code: string; validThrough: string; early?: boolean } | string | null,
) {
  const { soon, gift, show, until, missed, invite } = words[locale];
  const birthday = typeof offer === 'object' && offer !== null;
  const greeting = birthday && offer.early ? soon : words[locale].greeting;
  const title = birthday ? greeting : missed;
  const body = birthday
    ? `${greeting}\n${gift}: ${offer.percent}%. ${show}: ${offer.code}. ${until}: ${couponDate(locale, offer.validThrough)}.`
    : offer || invite;
  return { subject: `${salon}: ${title}`, text: marketingText(locale, body, book, unsubscribe) };
}
