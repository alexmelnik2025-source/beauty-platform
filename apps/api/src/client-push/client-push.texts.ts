import { clockParts, clockText, plainSpaces, salonTag, salonWords } from '../common/usa';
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
import { zonedToInstant } from '../scheduling/time';
import { waitlistFreeTitle } from '../waitlist/waitlist-templates';
import { visitChangeTitle } from '../mail/visit-change';
import { US_GIFT_CARD_WORDS } from '../vouchers/us-gift-card-words';

/** What a push shows on the lock screen: the visit, never contacts or prices. */
export interface PushText {
  title: string;
  body: string;
}

/** The salon's name, in a push that would be too long with the whole of it. */
const SALON_MAX = 30;

/** "pt 12 gru, 10:00" — short enough for a lock screen. */
export function shortWhen(date: Date, timeZone: string, locale: Locale): string {
  const tag = salonTag(LOCALE_TAGS[pushLocale(locale)], timeZone);
  return plainSpaces(
    new Intl.DateTimeFormat(tag, {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...clockParts(tag),
    }).format(date),
  );
}

/**
 * Push types the client app may receive (`data.type`); the app opens the visit `appointmentId`.
 * `waitlist_offer` (owner 08.12.2026) carries `waitlistEntryId` instead: the app opens the
 * waiting list in "Moje wizyty" with the held time to confirm or decline.
 * `birthday_gift` (owner 26.12.2026) carries `organizationId`: the app opens "Moje bonusy",
 * where the coupon of that salon is. `referral_reward` ("Refer a friend") carries the same and
 * opens the same screen, where the bonuses are. `voucher_paid` (owner 27.12.2026) opens the
 * vouchers of the wallet: one ordered in the app has been paid for at the salon. `search_alert`
 * (owner 02.01.2027) carries `searchAlertId`: the app opens that search again. `invib_consent` (N23) carries
 * `invibWorkId`: the app shows the photo and asks whether it may be shown.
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
  'search_alert',
  'order_pickup_reminder',
  'order_cancelled',
  'invib_consent',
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
  lv: 'Jūsu vizīte',
  et: 'Teie visiit',
  cs: 'Vaše návštěva',
  sk: 'Vaša návšteva',
  nl: 'Jouw afspraak',
  ro: 'Programarea dvs.',
  bg: 'Вашето посещение',
  hr: 'Vaš termin',
  sl: 'Vaš termin',
  da: 'Din tid',
  sv: 'Din bokning',
  fi: 'Varauksesi',
  el: 'Το ραντεβού σας',
  hu: 'Az Ön időpontja',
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
  'search_alert',
  'order_pickup_reminder',
  'order_cancelled',
  'invib_consent',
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

function appointmentTitle(type: AppointmentPushType, locale: Locale, timeZone: string): string {
  if (!CLIENT_PUSH_TYPES.includes(type)) return VISIT_TITLE[locale];
  if (type === 'client_changed') return visitChangeTitle(locale);
  if (type === 'client_awaiting_approval' && locale === 'en') {
    return 'Booking awaiting salon confirmation';
  }
  return clientSubject(
    type === 'client_reminder_days' ? 'client_reminder' : type,
    locale,
    timeZone,
  );
}

/** The push sent with a client email about a visit, in the email's words (its subject is the title). */
export function appointmentPushText(
  type: AppointmentPushType,
  locale: Locale,
  visit: { salonName: string; serviceName: string; startAt: Date; timeZone: string },
): PushText {
  locale = pushLocale(locale);
  return {
    title: appointmentTitle(type, locale, visit.timeZone),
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
      `Prekės, naudotos per Jūsų vizitą salone ${salon} (${service}, ${staff}):`,
    pickup: 'Galite jas atidėti ir atsiimti salone — mokėsite vietoje.',
    action: 'Atsiimkite salone',
  },
  de: {
    title: 'Damit haben wir Sie gestylt',
    intro: (salon, service, staff) =>
      `Produkte von Ihrem Termin bei ${salon} (${service}, ${staff}):`,
    pickup: 'Sie können sie zurücklegen lassen und im Salon abholen – Zahlung vor Ort.',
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
  lv: {
    title: 'Ko izmantojām Jūsu vizītē',
    intro: (salon, service, staff) =>
      `Preces, ko izmantojām Jūsu vizītē salonā ${salon} (${service}, ${staff}):`,
    pickup: 'Varat tās atlikt un saņemt salonā – apmaksa uz vietas.',
    action: 'Saņemt salonā',
  },
  et: {
    title: 'Mida me teie puhul kasutasime',
    intro: (salon, service, staff) =>
      `Teie visiidil kasutatud tooted – ${salon} (${service}, ${staff}):`,
    pickup: 'Saate need kõrvale panna ja salongis kätte saada – tasumine kohapeal.',
    action: 'Saan kätte salongis',
  },
  cs: {
    title: 'Čím jsme vás upravili',
    intro: (salon, service, staff) =>
      `Produkty použité při vaší návštěvě: ${salon} (${service}, ${staff}):`,
    pickup: 'Můžete si je nechat odložit a vyzvednout v salonu — platba na místě.',
    action: 'Vyzvednout v salonu',
  },
  sk: {
    title: 'Čo sme použili pri vašej návšteve',
    intro: (salon, service, staff) =>
      `Produkty použité pri vašej návšteve v salóne ${salon} (${service}, ${staff}):`,
    pickup: 'Môžete si ich nechať odložiť a vyzdvihnúť v salóne – platba na mieste.',
    action: 'Vyzdvihnúť v salóne',
  },
  nl: {
    title: 'Hiermee hebben we je gestyled',
    intro: (salon, service, staff) =>
      `Producten die bij je afspraak bij ${salon} zijn gebruikt (${service}, ${staff}):`,
    pickup: 'Je kunt ze apart laten leggen en in de salon afhalen. Betalen doe je daar.',
    action: 'Afhalen in de salon',
  },
  ro: {
    title: 'Ce am folosit la programare',
    intro: (salon, service, staff) =>
      `Produse folosite la programarea dvs. la ${salon} (${service}, ${staff}):`,
    pickup: 'Le puteți rezerva și ridica din salon — plata la fața locului.',
    action: 'Ridică din salon',
  },
  bg: {
    title: 'С какво Ви стилизирахме',
    intro: (salon, service, staff) =>
      `Продукти, използвани при посещението Ви в ${salon} (${service}, ${staff}):`,
    pickup: 'Може да ги запазите и да ги вземете от салона — плащате на място.',
    action: 'Вземане от салона',
  },
  hr: {
    title: 'Čime smo vas stilizirali',
    intro: (salon, service, staff) =>
      `Proizvodi korišteni na vašem terminu — ${salon} (${service}, ${staff}):`,
    pickup: 'Možemo ih odvojiti za vas, a vi ih preuzmite u salonu — plaćanje na licu mjesta.',
    action: 'Preuzmi u salonu',
  },
  sl: {
    title: 'S čim smo vas uredili',
    intro: (salon, service, staff) =>
      `Izdelki, uporabljeni na vašem terminu: ${salon} (${service}, ${staff}):`,
    pickup: 'Lahko si jih odložite in prevzamete v salonu — plačate tam.',
    action: 'Prevzem v salonu',
  },
  da: {
    title: 'Det stylede vi dig med',
    intro: (salon, service, staff) =>
      `Produkter brugt ved dit besøg hos ${salon} (${service}, ${staff}):`,
    pickup: 'Du kan få dem lagt til side og hente dem i salonen – du betaler på stedet.',
    action: 'Hent i salonen',
  },
  sv: {
    title: 'Det här stylade vi dig med',
    intro: (salon, service, staff) =>
      `Produkter som användes vid ditt besök hos ${salon} (${service}, ${staff}):`,
    pickup: 'Du kan lägga undan dem och hämta dem i salongen – du betalar på plats.',
    action: 'Hämta i salongen',
  },
  fi: {
    title: 'Näillä muotoilimme tyylisi',
    intro: (salon, service, staff) =>
      `Käynnilläsi käytetyt tuotteet, salonki ${salon} (${service}, ${staff}):`,
    pickup: 'Voit varata ne ja noutaa salongista – maksu paikan päällä.',
    action: 'Nouda salongista',
  },
  el: {
    title: 'Με τι σας περιποιηθήκαμε',
    intro: (salon, service, staff) =>
      `Προϊόντα που χρησιμοποιήθηκαν στο ραντεβού σας — ${salon} (${service}, ${staff}):`,
    pickup: 'Μπορείτε να τα κρατήσετε και να τα παραλάβετε στο σαλόνι — πληρώνετε εκεί.',
    action: 'Παραλαβή στο σαλόνι',
  },
  hu: {
    title: 'Ezekkel a termékekkel dolgoztunk',
    intro: (salon, service, staff) =>
      `A látogatásakor használt termékek – ${salon} (${service}, ${staff}):`,
    pickup: 'Kérheti a félretételüket, és átveheti őket a szalonban – fizetés a helyszínen.',
    action: 'Átveszem a szalonban',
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
      `Termin frei: ${day}, ${time} – bitte innerhalb von ${m} Min. bestätigen`,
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
  lv: {
    title: 'Jums ir rezervēts laiks',
    body: (day, time, m) => `Atbrīvojās laiks: ${day}, ${time} – apstipriniet ${m} min laikā`,
  },
  et: {
    title: 'Aeg ootab teid',
    body: (day, time, m) => `Aeg vabanes: ${day}, ${time} – kinnitage ${m} min jooksul`,
  },
  cs: {
    title: 'Čeká na vás termín',
    body: (day, time, m) => `Uvolnil se termín: ${day}, ${time} — potvrďte do ${m} min`,
  },
  sk: {
    title: 'Čaká na vás termín',
    body: (day, time, m) => `Uvoľnil sa termín: ${day}, ${time} – potvrďte ho do ${m} min`,
  },
  nl: {
    title: 'Er is een plek voor je',
    body: (day, time, m) => `Er is een plek vrij: ${day}, ${time}. Bevestig binnen ${m} min.`,
  },
  ro: {
    title: 'O oră liberă vă așteaptă',
    body: (day, time, m) => `S-a eliberat o oră: ${day}, ${time} — confirmați în ${m} min`,
  },
  bg: {
    title: 'Чака Ви свободен час',
    body: (day, time, m) => `Освободи се час: ${day}, ${time} — потвърдете до ${m} мин`,
  },
  hr: {
    title: 'Termin čeka na vas',
    body: (day, time, m) => `Oslobodio se termin: ${day}, ${time} — potvrdite u roku od ${m} min`,
  },
  sl: {
    title: 'Termin čaka na vas',
    body: (day, time, m) => `Sprostil se je termin: ${day}, ${time} — potrdite v ${m} min`,
  },
  da: {
    title: 'Der er en tid til dig',
    body: (day, time, m) => `Ledig tid: ${day} kl. ${time} – bekræft inden for ${m} min.`,
  },
  sv: {
    title: 'En tid väntar på dig',
    body: (day, time, m) => `En tid har blivit ledig: ${day}, ${time} – bekräfta inom ${m} min`,
  },
  fi: {
    title: 'Aika odottaa sinua',
    body: (day, time, m) => `Aika vapautui: ${day} klo ${time} – vahvista ${m} minuutin sisällä`,
  },
  el: {
    title: 'Μια ώρα σας περιμένει',
    body: (day, time, m) => `Ελευθερώθηκε ώρα: ${day}, ${time} — επιβεβαιώστε μέσα σε ${m} λεπ.`,
  },
  hu: {
    title: 'Egy időpont Önre vár',
    body: (day, time, m) =>
      `Felszabadult időpont: ${day}, ${time} – erősítse meg ${m} percen belül`,
  },
};

/** The push of a waiting-list offer: the day and time held, how long to confirm, the salon. */
export function waitlistOfferPushText(
  locale: Locale,
  offer: {
    salonName: string;
    serviceName: string;
    date: string;
    time: string;
    timeZone: string;
    minutes: number;
  },
): PushText {
  locale = pushLocale(locale);
  const words = WAITLIST_OFFER_WORDS[locale];
  const [y, m, d] = offer.date.split('-').map(Number) as [number, number, number];
  const day = new Intl.DateTimeFormat(salonTag(LOCALE_TAGS[locale], offer.timeZone), {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(Date.UTC(y, m - 1, d)));
  return {
    title: words.title,
    body: pushBody([
      words.body(day, clockText(offer.time, LOCALE_TAGS[locale], offer.timeZone), offer.minutes),
      serviceField(offer.serviceName),
      { text: offer.salonName, max: SALON_MAX },
    ]),
  };
}

/** Somebody is free for a search that found nobody: the first time, who, the service, the salon. */
export function searchAlertPushText(
  locale: Locale,
  offer: {
    salonName: string;
    serviceName: string;
    staffName: string;
    date: string;
    time: string;
    timeZone: string;
  },
): PushText {
  locale = pushLocale(locale);
  const [hours, minutes] = offer.time.split(':').map(Number) as [number, number];
  const start = zonedToInstant(offer.date, hours * 60 + minutes, offer.timeZone);
  return {
    title: waitlistFreeTitle(locale, offer.timeZone),
    body: pushBody([
      shortWhen(new Date(start), offer.timeZone, locale),
      { text: offer.staffName, max: SALON_MAX },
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
  lv: {
    soon: 'Tuvojas Jūsu dzimšanas diena!',
    today: 'Daudz laimes dzimšanas dienā!',
    gift: (percent, day) => `Dāvinām Jums ${percent}% atlaidi vizītei. Derīga līdz: ${day}.`,
  },
  et: {
    soon: 'Teie sünnipäev läheneb!',
    today: 'Palju õnne sünnipäevaks!',
    gift: (percent, day) => `Kingime visiidile ${percent}% soodustust. Kehtib kuni ${day}.`,
  },
  cs: {
    soon: 'Blíží se vaše narozeniny!',
    today: 'Všechno nejlepší k narozeninám!',
    gift: (percent, day) => `Dáváme vám slevu ${percent}\u00a0% na návštěvu do ${day}.`,
  },
  sk: {
    soon: 'Blížia sa vaše narodeniny!',
    today: 'Všetko najlepšie k narodeninám!',
    gift: (percent, day) => `Dávame vám zľavu ${percent}\u00a0% na návštevu do ${day}.`,
  },
  nl: {
    soon: 'Je bent bijna jarig!',
    today: 'Gefeliciteerd met je verjaardag!',
    gift: (percent, day) =>
      `Je krijgt ${percent}% korting op een afspraak, geldig tot en met ${day}.`,
  },
  ro: {
    soon: 'Se apropie ziua dvs. de naștere!',
    today: 'La mulți ani!',
    gift: (percent, day) => `Vă oferim ${percent}% reducere la o programare, până pe ${day}.`,
  },
  bg: {
    soon: 'Наближава рожденият Ви ден!',
    today: 'Честит рожден ден!',
    gift: (percent, day) => `Подаряваме Ви ${percent}% отстъпка за посещение до ${day}.`,
  },
  hr: {
    soon: 'Bliži se vaš rođendan!',
    today: 'Sretan rođendan!',
    gift: (percent, day) => `Darujemo vam ${percent}% popusta na termin do ${day}.`,
  },
  sl: {
    soon: 'Bliža se vaš rojstni dan!',
    today: 'Vse najboljše!',
    gift: (percent, day) => `Podarjamo vam ${percent}\u00a0% popusta na termin. Velja do: ${day}`,
  },
  da: {
    soon: 'Du har snart fødselsdag!',
    today: 'Tillykke med fødselsdagen!',
    gift: (percent, day) => `Du får ${percent}\u00a0% rabat på et besøg til og med ${day}.`,
  },
  sv: {
    soon: 'Du fyller snart år!',
    today: 'Grattis på födelsedagen!',
    gift: (percent, day) => `Du får ${percent} % rabatt på ett besök till och med ${day}.`,
  },
  fi: {
    soon: 'Syntymäpäiväsi lähestyy!',
    today: 'Hyvää syntymäpäivää!',
    gift: (percent, day) => `Saat käynnistä ${percent}\u00a0% alennusta ${day} asti.`,
  },
  el: {
    soon: 'Πλησιάζουν τα γενέθλιά σας!',
    today: 'Χρόνια πολλά!',
    gift: (percent, day) => `Σας χαρίζουμε έκπτωση ${percent}% σε ραντεβού έως ${day}.`,
  },
  hu: {
    soon: 'Közeleg a születésnapja!',
    today: 'Boldog születésnapot!',
    // The date ends with a full stop ("július 23."), which the ending "-ig" replaces.
    gift: (percent, day) =>
      `${percent}% kedvezményt adunk a látogatására, ${day.replace(/\.$/, '')}-ig érvényes.`,
  },
};

/**
 * The push of the birthday gift: the salon is the title; the body greets (before the birthday —
 * "is coming up"), names the discount and the last day the coupon works ("23 stycznia").
 */
export function birthdayGiftPushText(
  locale: Locale,
  gift: {
    salonName: string;
    percent: number;
    validThrough: string;
    early: boolean;
    timeZone: string;
  },
): PushText {
  const words = BIRTHDAY_GIFT_WORDS[locale] ?? BIRTHDAY_GIFT_WORDS.pl;
  const [y, m, d] = gift.validThrough.split('-').map(Number) as [number, number, number];
  const day = new Intl.DateTimeFormat(salonTag(LOCALE_TAGS[locale], gift.timeZone), {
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
  es: (amount) => `Su amigo ha venido: +${amount} de bonus.`,
  it: (amount) => `Il Suo amico è venuto: +${amount} di bonus.`,
  pt: (amount) => `O seu amigo veio: +${amount} de bónus.`,
  lv: (amount) => `Jūsu draugs atnāca: +${amount} bonusos.`,
  et: (amount) => `Teie sõber käis salongis: +${amount} boonustena.`,
  cs: (amount) => `Váš známý přišel: +${amount} v bonusech.`,
  sk: (amount) => `Prišiel k nám človek, ktorého ste pozvali: +${amount} v bonusoch.`,
  nl: (amount) => `Je vriend(in) is geweest: +${amount} bonus.`,
  ro: (amount) => `Prietenul dvs. a venit: +${amount} în bonusuri.`,
  bg: (amount) => `Ваш познат дойде: +${amount} в бонуси.`,
  hr: (amount) => `Vaš je prijatelj došao: +${amount} u bonusima.`,
  sl: (amount) => `Prišel je nekdo po vašem priporočilu: +${amount} bonusov.`,
  da: (amount) => `Din ven har været på besøg: +${amount} i bonus.`,
  sv: (amount) => `Din vän har varit här: +${amount} i bonus.`,
  fi: (amount) => `Ystäväsi kävi: +${amount} bonusta.`,
  el: (amount) => `Ο φίλος σας μας επισκέφθηκε: +${amount} σε μπόνους.`,
  hu: (amount) => `Az ismerőse eljött hozzánk: +${amount} bónusz.`,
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
    paid: (a) => `Die Geschenkkarte über ${a} ist bezahlt.`,
    mine: 'Sie können sie einlösen!',
    gift: 'Sie können sie verschenken!',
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
  lv: {
    paid: (a) => `Dāvanu karte ${a} vērtībā ir apmaksāta.`,
    mine: 'Varat to izmantot!',
    gift: 'Varat to dāvināt!',
  },
  et: {
    paid: (a) => `Kinkekaart (${a}) on makstud.`,
    mine: 'Võite seda kasutada!',
    gift: 'Võite selle kinkida!',
  },
  cs: {
    paid: (a) => `Dárkový poukaz na ${a} je zaplacený.`,
    mine: 'Můžete ho použít!',
    gift: 'Můžete ho darovat!',
  },
  sk: {
    paid: (a) => `Darčeková poukážka na ${a} je zaplatená.`,
    mine: 'Môžete ju použiť!',
    gift: 'Môžete ju darovať!',
  },
  nl: {
    paid: (a) => `De cadeaubon van ${a} is betaald.`,
    mine: 'Je kunt hem gebruiken!',
    gift: 'Je kunt hem cadeau geven!',
  },
  ro: {
    paid: (a) => `Cardul cadou de ${a} este plătit.`,
    mine: 'Îl puteți folosi!',
    gift: 'Îl puteți dărui!',
  },
  bg: {
    paid: (a) => `Подаръчният ваучер за ${a} е платен.`,
    mine: 'Може да го използвате!',
    gift: 'Може да го подарите!',
  },
  hr: {
    paid: (a) => `Poklon bon (${a}) je plaćen.`,
    mine: 'Možete ga koristiti!',
    gift: 'Možete ga pokloniti!',
  },
  sl: {
    paid: (a) => `Darilni bon za ${a} je plačan.`,
    mine: 'Lahko ga uporabite!',
    gift: 'Lahko ga podarite!',
  },
  da: {
    paid: (a) => `Gavekortet på ${a} er betalt.`,
    mine: 'Det er klar til brug!',
    gift: 'Det er klar til at give væk!',
  },
  sv: {
    paid: (a) => `Presentkortet på ${a} är betalt.`,
    mine: 'Du kan använda det nu!',
    gift: 'Nu kan du ge bort det!',
  },
  fi: {
    paid: (a) => `Lahjakortti (${a}) on maksettu.`,
    mine: 'Voit käyttää sitä heti!',
    gift: 'Voit antaa sen lahjaksi!',
  },
  el: {
    paid: (a) => `Η δωροκάρτα των ${a} πληρώθηκε.`,
    mine: 'Μπορείτε να τη χρησιμοποιήσετε!',
    gift: 'Μπορείτε να τη χαρίσετε!',
  },
  hu: {
    paid: (a) => `Ajándékkártya kifizetve: ${a}.`,
    mine: 'Már használhatja!',
    gift: 'Már odaajándékozhatja!',
  },
};

/** The push of a paid order: the salon and the amount; never the code, the names or the wish. */
export function voucherPaidPushText(
  locale: Locale,
  order: {
    salonName: string;
    amountGrosze: number;
    currency: string;
    gift: boolean;
    timeZone?: string;
    /** A salon in the USA. */
    neverExpires?: boolean;
  },
): PushText {
  const words = salonWords(VOUCHER_PAID_WORDS, pushLocale(locale), order.timeZone, {
    en: { paid: (a) => `The ${a} gift card is paid.` },
    es: { paid: (a) => `La tarjeta de regalo de ${a} está pagada.` },
  });
  const amount = formatWholeMoney(
    order.amountGrosze,
    order.currency,
    LOCALE_TAGS[pushLocale(locale)],
  );
  return {
    title: shorten(order.salonName, PUSH_TITLE_MAX),
    body: [
      words.paid(amount),
      order.gift ? words.gift : words.mine,
      ...(order.neverExpires ? [`${US_GIFT_CARD_WORDS[pushLocale(locale)].noExpiration}.`] : []),
    ].join(' '),
  };
}

const INVIB_CONSENT_WORDS: Record<Locale, { title: string; body: string }> = {
  pl: { title: '{n} prosi o zgodę', body: 'Chce pokazać zdjęcie z Twojej wizyty w InVib.' },
  uk: { title: '{n} просить про згоду', body: 'Хоче показати фото з вашого візиту в InVib.' },
  ru: { title: '{n} просит согласия', body: 'Хочет показать фото с вашего визита в InVib.' },
  en: {
    title: '{n} asks for your consent',
    body: 'Would like to show a photo from your visit in InVib.',
  },
  tr: {
    title: '{n} onayınızı istiyor',
    body: 'Ziyaretinizden bir fotoğrafı InVib’de göstermek istiyor.',
  },
  sq: {
    title: '{n} kërkon pëlqimin tuaj',
    body: 'Dëshiron të tregojë në InVib një foto nga vizita juaj.',
  },
  lt: { title: '{n} prašo sutikimo', body: 'Nori parodyti nuotrauką iš jūsų vizito „InVib“.' },
  de: {
    title: '{n} bittet um Ihre Zustimmung',
    body: 'Möchte ein Foto von Ihrem Termin in InVib zeigen.',
  },
  fr: {
    title: '{n} demande votre accord',
    body: 'Souhaite montrer une photo de votre rendez-vous dans InVib.',
  },
  es: { title: '{n} pide su permiso', body: 'Quiere mostrar en InVib una foto de su cita.' },
  it: {
    title: '{n} chiede il Suo consenso',
    body: 'Vorrebbe mostrare in InVib una foto del Suo appuntamento.',
  },
  pt: {
    title: '{n} pede o seu consentimento',
    body: 'Gostaria de mostrar no InVib uma foto da sua marcação.',
  },
  lv: { title: '{n} lūdz piekrišanu', body: 'Vēlas parādīt InVib fotoattēlu no jūsu vizītes.' },
  et: { title: '{n} palub nõusolekut', body: 'Soovib näidata InVibis fotot teie visiidist.' },
  cs: { title: '{n} žádá o souhlas', body: 'Chce v InVib ukázat fotku z vaší návštěvy.' },
  sk: { title: '{n} žiada o súhlas', body: 'Chce v InVib ukázať fotku z vašej návštevy.' },
  nl: {
    title: '{n} vraagt je toestemming',
    body: 'Wil een foto van je afspraak in InVib laten zien.',
  },
  ro: {
    title: '{n} vă cere acordul',
    body: 'Dorește să arate în InVib o fotografie de la vizita dvs.',
  },
  bg: { title: '{n} иска съгласие', body: 'Иска да покаже в InVib снимка от вашето посещение.' },
  hr: { title: '{n} traži pristanak', body: 'Želi u InVibu pokazati fotografiju s vašeg termina.' },
  sl: {
    title: '{n} prosi za soglasje',
    body: 'V InVib želi pokazati fotografijo z vašega termina.',
  },
  da: {
    title: '{n} beder om dit samtykke',
    body: 'Vil gerne vise et billede fra din tid i InVib.',
  },
  sv: { title: '{n} ber om ditt samtycke', body: 'Vill visa en bild från ditt besök i InVib.' },
  fi: { title: '{n} pyytää suostumustasi', body: 'Haluaa näyttää InVibissä kuvan käynniltäsi.' },
  el: {
    title: '{n}: αίτημα συγκατάθεσης',
    body: 'Θέλει να δείξει στο InVib μια φωτογραφία από την επίσκεψή σας.',
  },
  hu: {
    title: '{n} a hozzájárulását kéri',
    body: 'Szeretne megmutatni az InVibben egy fotót az Ön látogatásáról.',
  },
};

/** N23: the specialist and the salon; nothing about the visit itself. */
export function invibConsentPushText(
  locale: Locale,
  work: { staffName: string; salonName: string },
): PushText {
  const { title, body } = INVIB_CONSENT_WORDS[pushLocale(locale)];
  return {
    title: shorten(title.replace('{n}', shorten(work.staffName, SALON_MAX)), PUSH_TITLE_MAX),
    body: pushBody([body, { text: work.salonName, max: SALON_MAX }]),
  };
}
