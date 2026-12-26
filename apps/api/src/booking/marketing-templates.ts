import type { Locale } from '../generated/prisma/client';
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
} as const;

export function birthdayCouponName(locale: Locale) {
  return words[locale].gift;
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
    ? `${greeting}\n${gift}: ${offer.percent}%. ${show}: ${offer.code}. ${until}: ${offer.validThrough}.`
    : offer || invite;
  return { subject: `${salon}: ${title}`, text: marketingText(locale, body, book, unsubscribe) };
}
