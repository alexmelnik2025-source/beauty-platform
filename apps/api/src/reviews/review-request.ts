import { bonusReceipt } from '../loyalty/bonus-mail';
import { generateToken, hashToken } from '../common/crypto';
import type { Locale } from '../generated/prisma/client';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { visitTookPlace } from './took-place';

/**
 * Task 165b, part 2: "How was your visit?". When the salon collects reviews, the client gets
 * one email `requestHours` after a visit that took place — only with an email address and the
 * salon's marketing consent, and only while the visit has no review yet. Checked when the
 * email is queued and again when it is sent. The link opens the visit page with the review form.
 */

export const REVIEW_REQUEST = 'review_request';
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** A visit is asked about only within two days after its time to ask (not long-past visits). */
export const REQUEST_WINDOW_HOURS = 48;
/** The link in the email works as long as the review can be written. */
const LINK_DAYS = 30;

export interface ReviewRequestNotification {
  appointmentId: string;
}

type Db = Pick<
  PrismaService,
  'appointment' | 'consentRecord' | 'reviewSettings' | 'appointmentAccessToken'
>;

const WORDS: Record<
  Locale,
  {
    subject: (salon: string) => string;
    body: (salon: string, service: string, staff: string) => string;
    rate: string;
  }
> = {
  pl: {
    subject: (salon) => `${salon}: jak było?`,
    body: (salon, service, staff) =>
      `Dziękujemy za wizytę w ${salon} (${service}, ${staff}). Jak było? Twoja opinia pomoże innym klientom i specjaliście.`,
    rate: 'Oceń wizytę',
  },
  uk: {
    subject: (salon) => `${salon}: як усе пройшло?`,
    body: (salon, service, staff) =>
      `Дякуємо за візит у ${salon} (${service}, ${staff}). Як усе пройшло? Ваш відгук допоможе іншим клієнтам і майстру.`,
    rate: 'Оцінити візит',
  },
  ru: {
    subject: (salon) => `${salon}: как всё прошло?`,
    body: (salon, service, staff) =>
      `Спасибо за визит в ${salon} (${service}, ${staff}). Как всё прошло? Ваш отзыв поможет другим клиентам и мастеру.`,
    rate: 'Оценить визит',
  },
  en: {
    subject: (salon) => `${salon}: how was it?`,
    body: (salon, service, staff) =>
      `Thank you for visiting ${salon} (${service}, ${staff}). How was it? Your review helps other clients and the specialist.`,
    rate: 'Rate your visit',
  },
  tr: {
    subject: (salon) => `${salon}: nasıldı?`,
    body: (salon, service, staff) =>
      `${salon} ziyaretiniz için teşekkürler (${service}, ${staff}). Nasıldı? Yorumunuz diğer müşterilere ve uzmana yardımcı olur.`,
    rate: 'Ziyareti değerlendir',
  },
  sq: {
    subject: (salon) => `${salon}: si ishte?`,
    body: (salon, service, staff) =>
      `Faleminderit për vizitën në ${salon} (${service}, ${staff}). Si ishte? Mendimi juaj ndihmon klientët e tjerë dhe specialistin.`,
    rate: 'Vlerësoni vizitën',
  },
  lt: {
    subject: (salon) => `${salon}: ar patiko?`,
    body: (salon, service, staff) =>
      `Dėkojame, kad apsilankėte salone ${salon} (${service}, ${staff}). Ar patiko? Jūsų atsiliepimas padės kitiems klientams ir specialistui.`,
    rate: 'Įvertinti vizitą',
  },
  de: {
    subject: (salon) => `${salon}: Wie war es?`,
    body: (salon, service, staff) =>
      `Vielen Dank für Ihren Besuch bei ${salon} (${service}, ${staff}). Wie war es? Ihre Bewertung hilft anderen Kunden und dem Team.`,
    rate: 'Termin bewerten',
  },
  fr: {
    subject: (salon) => `${salon}\u00a0: comment était-ce\u00a0?`,
    body: (salon, service, staff) =>
      `Merci pour votre visite chez ${salon} (${service}, ${staff}). Comment était-ce\u00a0? Votre avis aide les autres clients et le spécialiste.`,
    rate: 'Donner mon avis\u00a0',
  },
  es: {
    subject: (salon) => `${salon}: ¿qué tal fue?`,
    body: (salon, service, staff) =>
      `Gracias por su visita a ${salon} (${service}, ${staff}). ¿Qué tal fue? Su opinión ayuda a otros clientes y al especialista.`,
    rate: 'Valorar la cita',
  },
  it: {
    subject: (salon) => `${salon}: com’è andata?`,
    body: (salon, service, staff) =>
      `Grazie per la Sua visita da ${salon} (${service}, ${staff}). Com’è andata? La Sua recensione aiuta gli altri clienti e lo specialista.`,
    rate: 'Valuta la visita',
  },
  pt: {
    subject: (salon) => `${salon}: como correu?`,
    body: (salon, service, staff) =>
      `Obrigado pela sua visita a ${salon} (${service}, ${staff}). Como correu? A sua avaliação ajuda outros clientes e o profissional.`,
    rate: 'Avaliar a visita',
  },
  lv: {
    subject: (salon) => `${salon}: kā patika?`,
    body: (salon, service, staff) =>
      `Paldies par vizīti salonā ${salon} (${service}, ${staff}). Kā patika? Jūsu atsauksme palīdzēs citiem klientiem un speciālistam.`,
    rate: 'Novērtēt vizīti',
  },
  et: {
    subject: (salon) => `${salon}: kuidas jäite rahule?`,
    body: (salon, service, staff) =>
      `Täname visiidi eest – ${salon} (${service}, ${staff}). Kuidas jäite rahule? Teie arvustus aitab teisi kliente ja spetsialisti.`,
    rate: 'Hinda visiiti',
  },
  cs: {
    subject: (salon) => `${salon}: jaké to bylo?`,
    body: (salon, service, staff) =>
      `Děkujeme za návštěvu: ${salon} (${service}, ${staff}). Jaké to bylo? Vaše recenze pomůže dalším klientům i specialistovi.`,
    rate: 'Ohodnotit návštěvu',
  },
  sk: {
    subject: (salon) => `${salon}: ako ste boli spokojní?`,
    body: (salon, service, staff) =>
      `Ďakujeme za návštevu salónu ${salon} (${service}, ${staff}). Ako ste boli spokojní? Vaša recenzia pomôže ďalším klientom aj špecialistovi.`,
    rate: 'Ohodnotiť návštevu',
  },
  nl: {
    subject: (salon) => `${salon}: hoe was het?`,
    body: (salon, service, staff) =>
      `Bedankt voor je bezoek aan ${salon} (${service}, ${staff}). Hoe was het? Je review helpt andere klanten en de specialist.`,
    rate: 'Afspraak beoordelen',
  },
  ro: {
    subject: (salon) => `${salon}: cum a fost?`,
    body: (salon, service, staff) =>
      `Vă mulțumim că ați venit la ${salon} (${service}, ${staff}). Cum a fost? Recenzia dvs. îi ajută pe alți clienți și pe specialist.`,
    rate: 'Evaluează programarea',
  },
  bg: {
    subject: (salon) => `${salon}: как беше?`,
    body: (salon, service, staff) =>
      `Благодарим за посещението в ${salon} (${service}, ${staff}). Как беше? Отзивът Ви ще помогне на други клиенти и на специалиста.`,
    rate: 'Оценете посещението',
  },
  hr: {
    subject: (salon) => `${salon}: kako je bilo?`,
    body: (salon, service, staff) =>
      `${salon} vam zahvaljuje na dolasku (${service}, ${staff}). Kako je bilo? Vaša će recenzija pomoći drugim klijentima i djelatniku.`,
    rate: 'Ocijeni termin',
  },
  sl: {
    subject: (salon) => `${salon}: kako je bilo?`,
    body: (salon, service, staff) =>
      `Hvala za vaš obisk: ${salon} (${service}, ${staff}). Kako je bilo? Vaše mnenje pomaga drugim strankam in izvajalcu.`,
    rate: 'Oceni termin',
  },
  da: {
    subject: (salon) => `${salon}: Hvordan gik det?`,
    body: (salon, service, staff) =>
      `Tak for dit besøg hos ${salon} (${service}, ${staff}). Hvordan gik det? Din anmeldelse hjælper både andre kunder og behandleren.`,
    rate: 'Bedøm besøget',
  },
  sv: {
    subject: (salon) => `${salon}: hur var det?`,
    body: (salon, service, staff) =>
      `Tack för ditt besök hos ${salon} (${service}, ${staff}). Hur var det? Ditt omdöme hjälper andra kunder och specialisten.`,
    rate: 'Betygsätt besöket',
  },
  fi: {
    subject: (salon) => `${salon}: millaista oli?`,
    body: (salon, service, staff) =>
      `Kiitos käynnistäsi salongissa ${salon} (${service}, ${staff}). Millaista oli? Arvostelusi auttaa muita asiakkaita ja tekijää.`,
    rate: 'Arvostele käynti',
  },
  el: {
    subject: (salon) => `${salon}: πώς ήταν;`,
    body: (salon, service, staff) =>
      `Ευχαριστούμε για την επίσκεψη — ${salon} (${service}, ${staff}). Πώς ήταν; Η κριτική σας βοηθά άλλους πελάτες και τον ειδικό.`,
    rate: 'Αξιολόγηση ραντεβού',
  },
  hu: {
    subject: (salon) => `${salon}: hogy tetszett?`,
    body: (salon, service, staff) =>
      `Köszönjük a látogatását – ${salon} (${service}, ${staff}). Hogy tetszett? Véleménye segít a többi vendégnek és a szakembernek.`,
    rate: 'Látogatás értékelése',
  },
};

export function renderReviewRequestEmail(
  locale: Locale,
  input: { salonName: string; serviceName: string; staffName: string; link: string },
): { subject: string; text: string } {
  const w = WORDS[locale] ?? WORDS.pl;
  return {
    subject: w.subject(input.salonName),
    text: `${w.body(input.salonName, input.serviceName, input.staffName)}\n\n${w.rate}: ${input.link}`,
  };
}

/** The visit with its salon, service, specialist and client when the email may (still) go. */
export async function reviewRequestCandidate(db: Db, appointmentId: string, now: Date) {
  const visit = await db.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      location: true,
      service: true,
      staff: true,
      customer: true,
      review: true,
      loyaltyEntries: {
        where: { type: 'earn', reversedBy: null },
        select: { points: true, account: { select: { balance: true, currency: true } } },
        take: 1,
      },
    },
  });
  if (!visit?.customer || visit.review) return null;
  if (!visitTookPlace(visit, now)) return null;
  const settings = await db.reviewSettings.findUnique({ where: { locationId: visit.locationId } });
  if (!settings?.enabled) return null;
  if (visit.endAt.getTime() + settings.requestHours * HOUR_MS > now.getTime()) return null;
  const { customer } = visit;
  if (!customer.email || customer.anonymizedAt) return null;
  const consent = await db.consentRecord.findFirst({
    where: { customerId: customer.id, type: 'marketing' },
    orderBy: { createdAt: 'desc' },
  });
  if (!consent?.granted) return null;
  return visit;
}

/** The email for a queued request, or null when it should no longer go. */
export async function reviewRequestMail(
  db: Db,
  config: { APP_WEB_URL: string },
  payload: ReviewRequestNotification,
  now = new Date(),
): Promise<MailMessage[] | null> {
  const visit = await reviewRequestCandidate(db, payload.appointmentId, now);
  if (!visit?.customer?.email) return null;
  const locale = visit.customer.locale;
  // Only token hashes are stored, so the email gets a fresh "manage" link.
  const token = generateToken();
  await db.appointmentAccessToken.create({
    data: {
      appointmentId: visit.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(visit.endAt.getTime() + LINK_DAYS * DAY_MS),
    },
  });
  const { subject, text } = renderReviewRequestEmail(locale, {
    salonName: visit.location.name,
    serviceName: visit.service.name,
    staffName: visit.staff.displayName,
    link: `${config.APP_WEB_URL}/${locale}/m/${token}#review`,
  });
  const earn = visit.loyaltyEntries[0];
  const receipt = earn
    ? bonusReceipt(
        locale,
        visit.location.name,
        earn.points,
        earn.account.balance,
        earn.account.currency,
      )
    : '';
  return [
    {
      to: visit.customer.email,
      subject,
      text: receipt ? `${text}\n\n${receipt}` : text,
      lang: locale,
      senderName: visit.location.name,
      ...(visit.location.email ? { replyTo: visit.location.email } : {}),
    },
  ];
}
