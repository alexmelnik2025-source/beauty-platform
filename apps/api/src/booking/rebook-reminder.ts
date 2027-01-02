import { salonTag } from '../common/usa';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Locale } from '../generated/prisma/client';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { LOCALE_TAGS } from './booking-templates';
import { visitTookPlace } from '../reviews/took-place';

/**
 * Task 165c: "time for your next visit". The salon switches it on in its settings
 * (Location.rebookReminderDays > 0) and may write its own words; the client gets one email
 * that many days after their last visit in the salon — only with an email, the salon's
 * marketing consent, no later visit and nothing booked ahead. Checked when the email is
 * queued and again when it is sent. Every email has a one-click "unsubscribe" link that
 * withdraws the marketing consent.
 */

export const REBOOK_REMINDER = 'rebook_reminder';
export const DAY_MS = 86_400_000;
/** A visit is reminded about only within a week after its date (not long-past visits). */
export const REBOOK_WINDOW_DAYS = 7;

export interface RebookReminderNotification {
  appointmentId: string;
}

type Db = Pick<PrismaService, 'appointment' | 'consentRecord'>;

const WORDS: Record<
  Locale,
  {
    subject: (salon: string) => string;
    body: (salon: string, date: string, service: string, staff: string) => string;
    book: string;
    unsubscribe: string;
  }
> = {
  pl: {
    subject: (salon) => `${salon}: pora na kolejną wizytę?`,
    body: (salon, date, service, staff) =>
      `Twoja ostatnia wizyta w ${salon} była ${date} (${service}, ${staff}). Pora na kolejną?`,
    book: 'Umów się online',
    unsubscribe: 'Nie chcesz takich wiadomości od salonu? Wypisz się',
  },
  uk: {
    subject: (salon) => `${salon}: час на наступний візит?`,
    body: (salon, date, service, staff) =>
      `Ваш останній візит у ${salon} був ${date} (${service}, ${staff}). Час на наступний?`,
    book: 'Записатися онлайн',
    unsubscribe: 'Не хочете таких повідомлень від салону? Відписатися',
  },
  ru: {
    subject: (salon) => `${salon}: пора на следующий визит?`,
    body: (salon, date, service, staff) =>
      `Ваш последний визит в ${salon} был ${date} (${service}, ${staff}). Пора на следующий?`,
    book: 'Записаться онлайн',
    unsubscribe: 'Не хотите таких сообщений от салона? Отписаться',
  },
  en: {
    subject: (salon) => `${salon}: time for your next visit?`,
    body: (salon, date, service, staff) =>
      `Your last visit to ${salon} was on ${date} (${service}, ${staff}). Time for the next one?`,
    book: 'Book online',
    unsubscribe: 'Don’t want messages like this from the salon? Unsubscribe',
  },
  tr: {
    subject: (salon) => `${salon}: bir sonraki randevu zamanı?`,
    body: (salon, date, service, staff) =>
      `${salon} salonundaki son randevunuz ${date} tarihindeydi (${service}, ${staff}). Bir sonrakinin zamanı geldi mi?`,
    book: 'Online randevu al',
    unsubscribe: 'Salondan bu tür mesajlar istemiyor musunuz? Abonelikten çıkın',
  },
  sq: {
    subject: (salon) => `${salon}: koha për vizitën e radhës?`,
    body: (salon, date, service, staff) =>
      `Vizita juaj e fundit në ${salon} ishte më ${date} (${service}, ${staff}). Koha për tjetrën?`,
    book: 'Rezervo online',
    unsubscribe: 'Nuk dëshironi mesazhe të tilla nga salloni? Çregjistrohuni',
  },
  lt: {
    subject: (salon) => `${salon}: metas kitam vizitui?`,
    body: (salon, date, service, staff) =>
      `Paskutinį kartą salone ${salon} lankėtės ${date} (${service}, ${staff}). Gal jau metas kitam vizitui?`,
    book: 'Rezervuoti internetu',
    unsubscribe: 'Nenorite tokių salono laiškų? Atsisakykite',
  },
  de: {
    subject: (salon) => `${salon}: Zeit für den nächsten Termin?`,
    body: (salon, date, service, staff) =>
      `Ihr letzter Termin bei ${salon} war am ${date} (${service}, ${staff}). Zeit für den nächsten?`,
    book: 'Online buchen',
    unsubscribe: 'Sie möchten solche Nachrichten vom Salon nicht mehr? Abbestellen',
  },
  fr: {
    subject: (salon) => `${salon}\u00a0: l’heure du prochain rendez-vous\u00a0?`,
    body: (salon, date, service, staff) =>
      `Votre dernier rendez-vous chez ${salon} était le ${date} (${service}, ${staff}). Et si vous repreniez rendez-vous\u00a0?`,
    book: 'Réserver en ligne\u00a0',
    unsubscribe: 'Vous ne voulez plus recevoir ces messages du salon\u00a0? Désabonnez-vous\u00a0',
  },
  es: {
    subject: (salon) => `${salon}: ¿hora de su próxima cita?`,
    body: (salon, date, service, staff) =>
      `Su última cita en ${salon} fue el ${date} (${service}, ${staff}). ¿Es hora de la próxima?`,
    book: 'Reservar en línea',
    unsubscribe: '¿No quiere recibir estos mensajes del salón? Darse de baja',
  },
  it: {
    subject: (salon) => `${salon}: è ora del prossimo appuntamento?`,
    body: (salon, date, service, staff) =>
      `La Sua ultima visita da ${salon} è stata il ${date} (${service}, ${staff}). È ora della prossima?`,
    book: 'Prenota online',
    unsubscribe: 'Non vuole più ricevere questi messaggi dal salone? Annulli l’iscrizione',
  },
  pt: {
    subject: (salon) => `${salon}: está na hora da próxima marcação?`,
    body: (salon, date, service, staff) =>
      `A sua última visita a ${salon} foi a ${date} (${service}, ${staff}). Está na hora da próxima?`,
    book: 'Marcar online',
    unsubscribe: 'Não quer receber estas mensagens do salão? Cancele a subscrição',
  },
  lv: {
    subject: (salon) => `${salon}: laiks nākamajai vizītei?`,
    body: (salon, date, service, staff) =>
      `Jūsu pēdējā vizīte salonā ${salon}: ${date} (${service}, ${staff}). Varbūt laiks nākamajai?`,
    book: 'Rezervēt tiešsaistē',
    unsubscribe: 'Nevēlaties saņemt šādas salona ziņas? Atteikties',
  },
  et: {
    subject: (salon) => `${salon}: kas on aeg järgmiseks visiidiks?`,
    body: (salon, date, service, staff) =>
      `Teie viimane visiit: ${salon}, ${date} (${service}, ${staff}). Kas on aeg järgmiseks?`,
    book: 'Broneeri veebis',
    unsubscribe: 'Kas te ei soovi salongilt selliseid sõnumeid? Loobuge neist',
  },
  cs: {
    subject: (salon) => `${salon}: čas na další návštěvu?`,
    body: (salon, date, service, staff) =>
      `Vaše poslední návštěva: ${salon}, ${date} (${service}, ${staff}). Je čas na další?`,
    book: 'Rezervovat online',
    unsubscribe: 'Nechcete takové zprávy od salonu? Odhlaste se',
  },
  sk: {
    subject: (salon) => `${salon}: je čas na ďalšiu návštevu?`,
    body: (salon, date, service, staff) =>
      `Vaša posledná návšteva v salóne ${salon} bola ${date} (${service}, ${staff}). Je čas na ďalšiu?`,
    book: 'Rezervovať online',
    unsubscribe: 'Nechcete dostávať takéto správy od salónu? Odhlásiť odber',
  },
  nl: {
    subject: (salon) => `${salon}: tijd voor je volgende afspraak?`,
    body: (salon, date, service, staff) =>
      `Je laatste afspraak bij ${salon} was op ${date} (${service}, ${staff}). Tijd voor de volgende?`,
    book: 'Online boeken',
    unsubscribe: 'Wil je dit soort berichten van de salon niet meer? Meld je af',
  },
  ro: {
    subject: (salon) => `${salon}: e timpul pentru o nouă programare?`,
    body: (salon, date, service, staff) =>
      `Ultima dvs. programare la ${salon} a fost pe ${date} (${service}, ${staff}). E timpul pentru următoarea?`,
    book: 'Programare online',
    unsubscribe: 'Nu mai doriți astfel de mesaje de la salon? Dezabonare',
  },
  bg: {
    subject: (salon) => `${salon}: време е за следващо посещение?`,
    body: (salon, date, service, staff) =>
      `Последното Ви посещение в ${salon} беше на ${date} (${service}, ${staff}). Време е за следващото?`,
    book: 'Запазете час онлайн',
    unsubscribe: 'Не искате такива съобщения от салона? Отпишете се',
  },
  hr: {
    subject: (salon) => `${salon}: vrijeme za sljedeći termin?`,
    body: (salon, date, service, staff) =>
      `${salon}: vaš zadnji termin bio je ${date} (${service}, ${staff}). Vrijeme je za sljedeći?`,
    book: 'Rezerviraj online',
    unsubscribe: 'Ne želite takve poruke salona? Odjavite se',
  },
  sl: {
    subject: (salon) => `${salon}: čas za naslednji termin?`,
    body: (salon, date, service, staff) =>
      `Vaš zadnji termin: ${salon}, ${date} (${service}, ${staff}). Je čas za naslednjega?`,
    book: 'Rezervirajte prek spleta',
    unsubscribe: 'Ne želite več takih sporočil salona? Odjavite se',
  },
  da: {
    subject: (salon) => `${salon}: Tid til næste besøg?`,
    body: (salon, date, service, staff) =>
      `Dit seneste besøg hos ${salon} var ${date} (${service}, ${staff}). Er det tid til det næste?`,
    book: 'Book online',
    unsubscribe: 'Vil du ikke have den slags beskeder fra salonen? Afmeld',
  },
  sv: {
    subject: (salon) => `${salon}: dags för nästa besök?`,
    body: (salon, date, service, staff) =>
      `Ditt senaste besök hos ${salon} var ${date} (${service}, ${staff}). Dags för nästa?`,
    book: 'Boka online',
    unsubscribe: 'Vill du inte få sådana här mejl från salongen? Avregistrera dig',
  },
  fi: {
    subject: (salon) => `${salon}: olisiko aika seuraavalle käynnille?`,
    body: (salon, date, service, staff) =>
      `Edellinen käyntisi salongissa ${salon} oli ${date} (${service}, ${staff}). Olisiko aika seuraavalle?`,
    book: 'Varaa aika netissä',
    unsubscribe: 'Etkö halua tällaisia viestejä salongilta? Peru viestit',
  },
  el: {
    subject: (salon) => `${salon}: ώρα για το επόμενο ραντεβού;`,
    body: (salon, date, service, staff) =>
      `Το τελευταίο ραντεβού σας (${salon}): ${date} — ${service}, ${staff}. Ώρα για το επόμενο;`,
    book: 'Κλείστε online',
    unsubscribe: 'Δεν θέλετε τέτοια μηνύματα από το σαλόνι; Διαγραφή από τη λίστα',
  },
  hu: {
    subject: (salon) => `${salon}: ideje a következő látogatásnak?`,
    body: (salon, date, service, staff) =>
      `Utolsó látogatása itt: ${salon} – ${date} (${service}, ${staff}). Ideje a következőnek?`,
    book: 'Online foglalás',
    unsubscribe: 'Nem kér ilyen üzeneteket a szalontól? Leiratkozás',
  },
};

/** The email text: the salon's own words (or the platform's), the booking link and "unsubscribe". */
export function renderRebookEmail(
  locale: Locale,
  input: {
    salonName: string;
    salonText: string | null;
    lastVisit: Date;
    timeZone: string;
    serviceName: string;
    staffName: string;
    bookLink: string;
    unsubscribeLink: string;
  },
): { subject: string; text: string } {
  const w = WORDS[locale];
  const date = new Intl.DateTimeFormat(salonTag(LOCALE_TAGS[locale], input.timeZone), {
    timeZone: input.timeZone,
    day: 'numeric',
    month: 'long',
  }).format(input.lastVisit);
  const body = input.salonText ?? w.body(input.salonName, date, input.serviceName, input.staffName);
  return {
    subject: w.subject(input.salonName),
    text: marketingText(locale, body, input.bookLink, input.unsubscribeLink),
  };
}

export function marketingText(
  locale: Locale,
  body: string,
  bookLink: string,
  unsubscribeLink: string,
) {
  const w = WORDS[locale];
  return `${body}\n\n${w.book}: ${bookLink}\n\n—\n${w.unsubscribe}: ${unsubscribeLink}`;
}

// ── The one-click unsubscribe link ─────────────────────

function signature(secret: string, customerId: string): Buffer {
  return createHmac('sha256', secret).update(`unsubscribe:${customerId}`).digest().subarray(0, 18);
}

/** `<customerId>.<signature>`: withdraws the client's marketing consent in that salon. */
export function unsubscribeToken(secret: string, customerId: string): string {
  return `${customerId}.${signature(secret, customerId).toString('base64url')}`;
}

/** The client the token was made for; null for a changed or made-up token. */
export function customerFromToken(secret: string, token: string): string | null {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 2) return null;
  const [customerId, sig] = parts;
  if (!customerId || !sig || !/^[0-9a-f-]{36}$/.test(customerId)) return null;
  const given = Buffer.from(sig);
  const expected = Buffer.from(signature(secret, customerId).toString('base64url'));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return customerId;
}

// ── Who gets it ────────────────────────────────────────

/**
 * The visit, its salon and client when the email may (still) go: the salon has it on, the
 * visit took place, the client has an email and the salon's marketing consent, and no later
 * visit at this location or upcoming booking anywhere in the organization exists. null otherwise.
 */
export async function rebookCandidate(db: Db, appointmentId: string, now: Date, followUp = false) {
  const visit = await reachableVisit(db, appointmentId, now);
  if (!visit) return null;
  const { location } = visit;
  if (followUp) return location.winbackEnabled ? visit : null;
  // N13: "Pora wrócić" takes this message over.
  if (location.rebookReminderDays <= 0 || location.comebackEnabled) return null;
  // The salon may have changed the delay while the first reminder was pending.
  const due = visit.endAt.getTime() + location.rebookReminderDays * DAY_MS;
  if (now.getTime() < due) return null;
  // With the 30-day limit a message may wait longer than the week.
  if (!location.marketingRules && now.getTime() >= due + REBOOK_WINDOW_DAYS * DAY_MS) return null;
  return visit;
}

/** The visit when its client may be written to at all, whatever the message. */
export async function reachableVisit(db: Db, appointmentId: string, now: Date) {
  const visit = await db.appointment.findUnique({
    where: { id: appointmentId },
    include: { location: true, service: true, staff: true, customer: true },
  });
  if (!visit?.customer || !visit.customerId) return null;
  const { location, customer } = visit;
  if (!visitTookPlace(visit, now)) return null;
  if (!customer.email || customer.anonymizedAt) return null;
  const consent = await db.consentRecord.findFirst({
    where: { customerId: customer.id, type: 'marketing' },
    orderBy: { createdAt: 'desc' },
  });
  if (!consent?.granted) return null;
  const later = await db.appointment.count({
    where: {
      customerId: customer.id,
      OR: [
        {
          locationId: location.id,
          startAt: { gt: visit.startAt },
          status: { in: ['held', 'confirmed', 'completed', 'no_show'] },
        },
        {
          location: { organizationId: location.organizationId },
          startAt: { gt: now },
          status: { in: ['held', 'confirmed'] },
        },
      ],
    },
  });
  if (later > 0) return null;
  return visit;
}

/** The email for a queued reminder, or null when it should no longer go. */
export async function rebookMail(
  db: Db,
  config: { APP_WEB_URL: string; JWT_ACCESS_SECRET: string },
  payload: RebookReminderNotification,
  now = new Date(),
): Promise<MailMessage[] | null> {
  const visit = await rebookCandidate(db, payload.appointmentId, now);
  if (!visit?.customer?.email) return null;
  const locale = visit.customer.locale;
  const web = config.APP_WEB_URL;
  const query = new URLSearchParams({ service: visit.serviceId, staff: visit.staffId });
  const token = unsubscribeToken(config.JWT_ACCESS_SECRET, visit.customer.id);
  const { subject, text } = renderRebookEmail(locale, {
    salonName: visit.location.name,
    salonText: visit.location.rebookReminderText,
    lastVisit: visit.startAt,
    timeZone: visit.location.timezone,
    serviceName: visit.service.name,
    staffName: visit.staff.displayName,
    bookLink: `${web}/${locale}/b/${visit.location.slug}?${query}`,
    unsubscribeLink: `${web}/${locale}/u/${encodeURIComponent(token)}`,
  });
  return [
    {
      to: visit.customer.email,
      subject,
      text,
      lang: locale,
      senderName: visit.location.name,
      ...(visit.location.email ? { replyTo: visit.location.email } : {}),
    },
  ];
}
