import { formatWholeMoney } from '../common/currency';
import { clientSubject, formatPrice, LOCALE_TAGS } from '../booking/booking-templates';
import type { Locale } from '../generated/prisma/client';
import {
  fitList,
  PUSH_BODY_MAX,
  PUSH_TITLE_MAX,
  pushBody,
  serviceField,
  shorten,
} from '../push/push-fit';
import { pushLocale } from '../push/push-texts';
import { visitChangeTitle } from '../mail/visit-change';

/** What a push shows on the lock screen: the visit, never contacts or prices. */
export interface PushText {
  title: string;
  body: string;
}

/** The salon's name, in a push that would be too long with the whole of it. */
const SALON_MAX = 30;

/** "pt 12 gru, 10:00" — short enough for a lock screen. */
export function shortWhen(date: Date, timeZone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[pushLocale(locale)], {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * Push types the client app may receive (`data.type`); the app opens the visit `appointmentId`.
 * `waitlist_offer` (owner 08.12.2026) carries `waitlistEntryId` instead: the app opens the
 * waiting list in "Moje wizyty" with the held time to confirm or decline.
 * `birthday_gift` (owner 26.12.2026) carries `organizationId`: the app opens "Moje bonusy",
 * where the coupon of that salon is. `referral_reward` ("Refer a friend") carries the same and
 * opens the same screen, where the bonuses are. `voucher_paid` (owner 27.12.2026) opens the
 * vouchers of the wallet: one ordered in the app has been paid for at the salon.
 */
export const CLIENT_PUSH_TYPES = [
  'client_confirmation',
  'client_awaiting_approval',
  'client_reminder_days',
  'client_reminder',
  'client_rescheduled',
  'client_changed',
  'client_cancelled',
  'visit_summary',
  'waitlist_offer',
  'birthday_gift',
  'referral_reward',
  'voucher_paid',
] as const;
export type ClientPushType = (typeof CLIENT_PUSH_TYPES)[number];

const VISIT_TITLE: Record<Locale, string> = {
  pl: 'Twoja wizyta',
  uk: 'Ваш візит',
  ru: 'Ваш визит',
  en: 'Your appointment',
  tr: 'Randevunuz',
  sq: 'Takimi juaj',
  lt: 'Jūsų vizitas',
  de: 'Ihr Termin',
  fr: 'Votre rendez-vous',
  es: 'Su cita',
  it: 'Il Suo appuntamento',
  pt: 'A sua marcação',
};

/**
 * Pushes that are not a visit email in short: each has a text function of its own below.
 * A new kind of this sort is one more line here (and its sample in e118-push-texts.spec.ts).
 */
export const OWN_TEXT_PUSH_TYPES = [
  'visit_summary',
  'waitlist_offer',
  'birthday_gift',
  'referral_reward',
  'voucher_paid',
] as const satisfies readonly ClientPushType[];
export type OwnTextPushType = (typeof OWN_TEXT_PUSH_TYPES)[number];
export type AppointmentPushType = Exclude<ClientPushType, OwnTextPushType>;

/** Does this email about a visit go to the client's phones too, with `appointmentPushText`? */
export function isAppointmentPushType(type: string): type is AppointmentPushType {
  return (
    (CLIENT_PUSH_TYPES as readonly string[]).includes(type) &&
    !(OWN_TEXT_PUSH_TYPES as readonly string[]).includes(type)
  );
}

function appointmentTitle(type: AppointmentPushType, locale: Locale): string {
  if (!CLIENT_PUSH_TYPES.includes(type)) return VISIT_TITLE[locale];
  if (type === 'client_changed') return visitChangeTitle(locale);
  if (type === 'client_awaiting_approval' && locale === 'en') {
    return 'Booking awaiting salon confirmation';
  }
  return clientSubject(type === 'client_reminder_days' ? 'client_reminder' : type, locale);
}

/** The push sent with a client email about a visit, in the email's words (its subject is the title). */
export function appointmentPushText(
  type: AppointmentPushType,
  locale: Locale,
  visit: { salonName: string; serviceName: string; startAt: Date; timeZone: string },
): PushText {
  locale = pushLocale(locale);
  return {
    title: appointmentTitle(type, locale),
    body: pushBody([
      shortWhen(visit.startAt, visit.timeZone, locale),
      serviceField(visit.serviceName),
      { text: visit.salonName, max: SALON_MAX },
    ]),
  };
}

interface SummaryWords {
  title: string;
  intro: (salon: string, service: string, staff: string) => string;
  pickup: string;
  action: string;
}

/**
 * "Czym Cię stylizowaliśmy": service information about the client's own visit — which products
 * were used — and how to reserve them for pickup (paid at the salon). No discounts, no promotion.
 */
export const VISIT_SUMMARY_WORDS: Record<Locale, SummaryWords> = {
  pl: {
    title: 'Czym Cię stylizowaliśmy',
    intro: (salon, service, staff) =>
      `Produkty użyte podczas Twojej wizyty w ${salon} (${service}, ${staff}):`,
    pickup: 'Możesz je odłożyć i odebrać w salonie — płatność na miejscu.',
    action: 'Odbierz w salonie',
  },
  en: {
    title: 'What we styled you with',
    intro: (salon, service, staff) =>
      `Products used at your visit to ${salon} (${service}, ${staff}):`,
    pickup: 'You can reserve them and pick them up at the salon — you pay there.',
    action: 'Pick up at the salon',
  },
  uk: {
    title: 'Чим ми вас стилізували',
    intro: (salon, service, staff) =>
      `Продукти, використані під час вашого візиту в ${salon} (${service}, ${staff}):`,
    pickup: 'Їх можна відкласти й забрати в салоні — оплата на місці.',
    action: 'Забрати в салоні',
  },
  ru: {
    title: 'Чем мы вас стилизовали',
    intro: (salon, service, staff) =>
      `Продукты, использованные во время вашего визита в ${salon} (${service}, ${staff}):`,
    pickup: 'Их можно отложить и забрать в салоне — оплата на месте.',
    action: 'Забрать в салоне',
  },
  tr: {
    title: 'Sizi neyle şekillendirdik',
    intro: (salon, service, staff) =>
      `${salon} ziyaretinizde kullanılan ürünler (${service}, ${staff}):`,
    pickup: 'Bunları ayırtıp salonda teslim alabilirsiniz — ödeme salonda.',
    action: 'Salonda teslim al',
  },
  sq: {
    title: 'Me çfarë ju stiluam',
    intro: (salon, service, staff) =>
      `Produktet e përdorura gjatë vizitës suaj në ${salon} (${service}, ${staff}):`,
    pickup: 'Mund t’i rezervoni dhe t’i merrni në sallon — paguani atje.',
    action: 'Merre në sallon',
  },
  lt: {
    title: 'Kuo Jus stilizavome',
    intro: (salon, service, staff) =>
      `Produktai, naudoti per Jūsų vizitą salone ${salon} (${service}, ${staff}):`,
    pickup: 'Galite juos rezervuoti ir atsiimti salone — mokėsite vietoje.',
    action: 'Atsiimkite salone',
  },
  de: {
    title: 'Damit haben wir Sie gestylt',
    intro: (salon, service, staff) =>
      `Produkte von Ihrem Termin bei ${salon} (${service}, ${staff}):`,
    pickup: 'Sie können sie zurücklegen lassen und im Salon abholen — Zahlung vor Ort.',
    action: 'Im Salon abholen',
  },
  fr: {
    title: 'Les produits de votre coiffage',
    intro: (salon, service, staff) =>
      `Produits utilisés lors de votre rendez-vous chez ${salon} (${service}, ${staff})\u00a0:`,
    pickup: 'Vous pouvez les réserver et les retirer au salon — paiement sur place.',
    action: 'À retirer au salon',
  },
  es: {
    title: 'Con qué le hemos peinado',
    intro: (salon, service, staff) =>
      `Productos usados en su cita en ${salon} (${service}, ${staff}):`,
    pickup: 'Puede reservarlos y recogerlos en el salón; se paga allí.',
    action: 'Recoger en el salón',
  },
  it: {
    title: 'I prodotti usati per il Suo styling',
    intro: (salon, service, staff) =>
      `Prodotti usati durante la Sua visita da ${salon} (${service}, ${staff}):`,
    pickup: 'Può riservarli e ritirarli in salone: si paga sul posto.',
    action: 'Ritiro in salone',
  },
  pt: {
    title: 'Os produtos que usámos no seu penteado',
    intro: (salon, service, staff) =>
      `Produtos usados na sua visita a ${salon} (${service}, ${staff}):`,
    pickup: 'Pode reservá-los e levantá-los no salão — o pagamento é feito lá.',
    action: 'Levantar no salão',
  },
};

/** The push of the visit summary: the salon and the products' names. */
export function visitSummaryPushText(
  locale: Locale,
  input: { salonName: string; products: string[] },
): PushText {
  const w = VISIT_SUMMARY_WORDS[pushLocale(locale)];
  const text = (salon: string, products: string) => `${salon}: ${products}. ${w.action}.`;
  const full = text(input.salonName, input.products.join(', '));
  const salon = shorten(input.salonName, SALON_MAX);
  return {
    title: w.title,
    body:
      full.length <= PUSH_BODY_MAX
        ? full
        : text(salon, fitList({ items: input.products }, PUSH_BODY_MAX - text(salon, '').length)),
  };
}

/** A product line of the visit summary email: "Pomada — 25,00 zł". */
export function productLine(
  locale: Locale,
  product: { name: string; priceGrosze: number },
  currency: string,
): string {
  return `${product.name} — ${formatPrice(product.priceGrosze, currency, locale)}`;
}

/** Owner 08.12.2026: «Zwolnił się termin {day}, {time} — potwierdź w ciągu 30 min». */
const WAITLIST_OFFER_WORDS: Record<
  Locale,
  { title: string; body: (day: string, time: string, minutes: number) => string }
> = {
  pl: {
    title: 'Termin czeka na Ciebie',
    body: (day, time, m) => `Zwolnił się termin ${day}, ${time} — potwierdź w ciągu ${m} min`,
  },
  en: {
    title: 'A time is waiting for you',
    body: (day, time, m) => `A time has freed up: ${day}, ${time} — confirm within ${m} min`,
  },
  uk: {
    title: 'Час чекає на вас',
    body: (day, time, m) => `Звільнився час ${day}, ${time} — підтвердіть протягом ${m} хв`,
  },
  ru: {
    title: 'Время ждёт вас',
    body: (day, time, m) => `Освободилось время ${day}, ${time} — подтвердите в течение ${m} мин`,
  },
  tr: {
    title: 'Bir saat sizi bekliyor',
    body: (day, time, m) => `Bir saat boşaldı: ${day}, ${time} — ${m} dk içinde onaylayın`,
  },
  sq: {
    title: 'Një orar ju pret',
    body: (day, time, m) => `U lirua një orar ${day}, ${time} — konfirmoni brenda ${m} min`,
  },
  lt: {
    title: 'Jūsų laukia laisvas laikas',
    body: (day, time, m) => `Atsilaisvino laikas: ${day}, ${time} — patvirtinkite per ${m} min.`,
  },
  de: {
    title: 'Ein Termin wartet auf Sie',
    body: (day, time, m) =>
      `Termin frei: ${day}, ${time} — bitte innerhalb von ${m} Min. bestätigen`,
  },
  fr: {
    title: 'Un créneau vous attend',
    body: (day, time, m) => `Créneau libéré\u00a0: ${day}, ${time} — confirmez sous ${m} min`,
  },
  es: {
    title: 'Hay una hora esperándole',
    body: (day, time, m) => `Hora libre: ${day}, ${time} — confirme en ${m} min`,
  },
  it: {
    title: 'Un orario La aspetta',
    body: (day, time, m) => `Orario libero: ${day}, ${time} — confermi entro ${m} min`,
  },
  pt: {
    title: 'Há um horário à sua espera',
    body: (day, time, m) => `Horário livre: ${day}, ${time} — confirme em ${m} min`,
  },
};

/** The push of a waiting-list offer: the day and time held, how long to confirm, the salon. */
export function waitlistOfferPushText(
  locale: Locale,
  offer: { salonName: string; serviceName: string; date: string; time: string; minutes: number },
): PushText {
  locale = pushLocale(locale);
  const words = WAITLIST_OFFER_WORDS[locale];
  const [y, m, d] = offer.date.split('-').map(Number) as [number, number, number];
  const day = new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(Date.UTC(y, m - 1, d)));
  return {
    title: words.title,
    body: pushBody([
      words.body(day, offer.time, offer.minutes),
      serviceField(offer.serviceName),
      { text: offer.salonName, max: SALON_MAX },
    ]),
  };
}

/** Owner 26.12.2026: «Zbliżają się Twoje urodziny! Dajemy 15% zniżki na wizytę do 23 stycznia». */
const BIRTHDAY_GIFT_WORDS: Record<
  Locale,
  { soon: string; today: string; gift: (percent: number, day: string) => string }
> = {
  pl: {
    soon: 'Zbliżają się Twoje urodziny!',
    today: 'Wszystkiego najlepszego!',
    gift: (percent, day) => `Dajemy ${percent}% zniżki na wizytę do ${day}.`,
  },
  en: {
    soon: 'Your birthday is coming up!',
    today: 'Happy birthday!',
    gift: (percent, day) => `Here is ${percent}% off a visit, valid through ${day}.`,
  },
  uk: {
    soon: 'Скоро ваш день народження!',
    today: 'З днем народження!',
    gift: (percent, day) => `Даруємо знижку ${percent}% на візит до ${day}.`,
  },
  ru: {
    soon: 'Скоро ваш день рождения!',
    today: 'С днём рождения!',
    gift: (percent, day) => `Дарим скидку ${percent}% на визит до ${day}.`,
  },
  tr: {
    soon: 'Doğum gününüz yaklaşıyor!',
    today: 'Doğum gününüz kutlu olsun!',
    gift: (percent, day) => `Randevunuzda %${percent} indirim hediyemiz, ${day} tarihine kadar.`,
  },
  sq: {
    soon: 'Ditëlindja juaj po afron!',
    today: 'Gëzuar ditëlindjen!',
    gift: (percent, day) => `Ju dhurojmë ${percent}% zbritje për një vizitë, deri më ${day}.`,
  },
  lt: {
    soon: 'Artėja Jūsų gimtadienis!',
    today: 'Su gimtadieniu!',
    // The date is not last: it ends with "d." and would double the full stop.
    gift: (percent, day) => `Iki ${day} dovanojame Jums ${percent}\u00a0% nuolaidą vizitui.`,
  },
  de: {
    soon: 'Ihr Geburtstag steht bevor!',
    today: 'Alles Gute zum Geburtstag!',
    gift: (percent, day) =>
      `Wir schenken Ihnen ${percent}\u00a0% Rabatt auf einen Termin bis ${day}.`,
  },
  fr: {
    soon: 'Votre anniversaire approche\u00a0!',
    today: 'Joyeux anniversaire\u00a0!',
    gift: (percent, day) =>
      `Nous vous offrons ${percent}\u00a0% de réduction sur un rendez-vous jusqu’au ${day}.`,
  },
  es: {
    soon: '¡Se acerca su cumpleaños!',
    today: '¡Feliz cumpleaños!',
    gift: (percent, day) =>
      `Le regalamos un ${percent}\u00a0% de descuento en una cita hasta el ${day}.`,
  },
  it: {
    soon: 'Il Suo compleanno si avvicina!',
    today: 'Buon compleanno!',
    gift: (percent, day) =>
      `In regalo per Lei: ${percent}% di sconto su una visita entro il ${day}.`,
  },
  pt: {
    soon: 'O seu aniversário está a chegar!',
    today: 'Feliz aniversário!',
    gift: (percent, day) => `Oferecemos-lhe ${percent}% de desconto numa visita até ${day}.`,
  },
};

/**
 * The push of the birthday gift: the salon is the title; the body greets (before the birthday —
 * "is coming up"), names the discount and the last day the coupon works ("23 stycznia").
 */
export function birthdayGiftPushText(
  locale: Locale,
  gift: { salonName: string; percent: number; validThrough: string; early: boolean },
): PushText {
  const words = BIRTHDAY_GIFT_WORDS[locale] ?? BIRTHDAY_GIFT_WORDS.pl;
  const [y, m, d] = gift.validThrough.split('-').map(Number) as [number, number, number];
  const day = new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  }).format(new Date(Date.UTC(y, m - 1, d)));
  return {
    title: gift.salonName,
    body: `${gift.early ? words.soon : words.today} ${words.gift(gift.percent, day)}`,
  };
}

/** "Refer a friend": «Twój znajomy przyszedł: +20,00 zł w bonusach». */
const REFERRAL_REWARD_WORDS: Record<Locale, (amount: string) => string> = {
  pl: (amount) => `Twój znajomy przyszedł: +${amount} w bonusach.`,
  en: (amount) => `Your friend came: +${amount} in bonuses.`,
  uk: (amount) => `Ваш друг прийшов: +${amount} бонусами.`,
  ru: (amount) => `Ваш друг пришёл: +${amount} бонусами.`,
  tr: (amount) => `Arkadaşınız geldi: +${amount} bonus.`,
  sq: (amount) => `Miku juaj erdhi: +${amount} bonuse.`,
  lt: (amount) => `Apsilankė Jūsų draugas: +${amount} bonusų.`,
  de: (amount) => `Ihre Empfehlung war da: +${amount} Bonusguthaben.`,
  fr: (amount) => `Votre ami est venu\u00a0: +${amount} de bonus.`,
  es: (amount) => `Su amigo ha venido: +${amount} en bonificaciones.`,
  it: (amount) => `Il Suo amico è venuto: +${amount} di bonus.`,
  pt: (amount) => `O seu amigo veio: +${amount} de bónus.`,
};

/**
 * The push of a "Refer a friend" reward: the salon is the title, the body says how much was
 * credited. Never the friend's name: a push may show on a locked screen.
 */
export function referralRewardPushText(
  locale: Locale,
  reward: { salonName: string; rewardGrosze: number; currency: string },
): PushText {
  const words = REFERRAL_REWARD_WORDS[locale] ?? REFERRAL_REWARD_WORDS.pl;
  return {
    title: reward.salonName,
    body: words(formatPrice(reward.rewardGrosze, reward.currency, locale)),
  };
}

/** Owner 27.12.2026: «Сертификат на 200 zł оплачен. Можно тратить!» */
const VOUCHER_PAID_WORDS: Record<
  Locale,
  { paid: (amount: string) => string; mine: string; gift: string }
> = {
  pl: {
    paid: (a) => `Karta podarunkowa na ${a} opłacona.`,
    mine: 'Można korzystać!',
    gift: 'Można podarować!',
  },
  en: {
    paid: (a) => `The ${a} voucher is paid.`,
    mine: 'Ready to spend!',
    gift: 'Ready to give!',
  },
  uk: {
    paid: (a) => `Сертифікат на ${a} оплачено.`,
    mine: 'Можна витрачати!',
    gift: 'Можна дарувати!',
  },
  ru: { paid: (a) => `Сертификат на ${a} оплачен.`, mine: 'Можно тратить!', gift: 'Можно дарить!' },
  tr: {
    paid: (a) => `${a} tutarındaki hediye çeki ödendi.`,
    mine: 'Kullanabilirsiniz!',
    gift: 'Hediye edebilirsiniz!',
  },
  sq: {
    paid: (a) => `Kuponi prej ${a} u pagua.`,
    mine: 'Mund ta përdorni!',
    gift: 'Mund ta dhuroni!',
  },
  lt: {
    paid: (a) => `${a} dovanų kortelė apmokėta.`,
    mine: 'Galite ja naudotis!',
    gift: 'Galite ją padovanoti!',
  },
  de: {
    paid: (a) => `Der Gutschein über ${a} ist bezahlt.`,
    mine: 'Sie können ihn einlösen!',
    gift: 'Sie können ihn verschenken!',
  },
  fr: {
    paid: (a) => `La carte cadeau de ${a} est payée.`,
    mine: 'Vous pouvez l’utiliser\u00a0!',
    gift: 'Vous pouvez l’offrir\u00a0!',
  },
  es: {
    paid: (a) => `La tarjeta regalo de ${a} está pagada.`,
    mine: '¡Ya puede usarla!',
    gift: '¡Ya puede regalarla!',
  },
  it: {
    paid: (a) => `La carta regalo da ${a} è stata pagata.`,
    mine: 'Può usarla!',
    gift: 'Può regalarla!',
  },
  pt: {
    paid: (a) => `O cartão-oferta de ${a} está pago.`,
    mine: 'Já o pode usar!',
    gift: 'Já o pode oferecer!',
  },
};

/** The push of a paid order: the salon and the amount; never the code, the names or the wish. */
export function voucherPaidPushText(
  locale: Locale,
  order: { salonName: string; amountGrosze: number; currency: string; gift: boolean },
): PushText {
  const words = VOUCHER_PAID_WORDS[pushLocale(locale)];
  const amount = formatWholeMoney(
    order.amountGrosze,
    order.currency,
    LOCALE_TAGS[pushLocale(locale)],
  );
  return {
    title: shorten(order.salonName, PUSH_TITLE_MAX),
    body: `${words.paid(amount)} ${order.gift ? words.gift : words.mine}`,
  };
}
