import { HttpException, Logger } from '@nestjs/common';
import { clockParts, salonTag } from '../common/usa';
import { safeError } from '../common/safe-error';
import type { AppConfig } from '../config/config';
import type { Locale, Location, Prisma } from '../generated/prisma/client';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { TOOK_PLACE_WHERE } from '../reviews/took-place';
import type { AvailabilityService } from '../scheduling/availability.service';
import type { Slot } from '../scheduling/slots';
import { addDays, localToday } from '../scheduling/time';
import { LOCALE_TAGS } from './booking-templates';
import { rhythm } from './customers.service';
import { COMEBACK, earliestMarketing } from './marketing-limit';
import { notQueuedYet } from './queued';
import {
  DAY_MS,
  REBOOK_WINDOW_DAYS,
  marketingText,
  reachableVisit,
  rebookCandidate,
  unsubscribeToken,
} from './rebook-reminder';
import { Postponed, WINBACK } from './rebook-reminder-campaigns';

/**
 * N13 "Pora wrócić": when the client's own usual break is over (`rhythm`; with fewer than three
 * visits — the salon's number of days) they get one message with the three nearest free times of
 * their specialist. No discount. Consent, no visit ahead and the salon's switch are checked when it
 * is queued and again when it is sent; the 30-day limit and the hours are in `marketing-limit.ts`.
 */

type Candidate = NonNullable<Awaited<ReturnType<typeof comebackCandidate>>>;

/** Days after the last visit; null = this client is not written to. */
export function comebackAfter(
  starts: Date[],
  salon: Pick<Location, 'comebackHabit' | 'comebackDays'>,
): number | null {
  const usual = rhythm(starts);
  if (usual !== null) return salon.comebackHabit ? usual : null;
  return salon.comebackDays || null;
}

/** The client's last visit, in this salon, when "Pora wrócić" may (still) go, with its day. */
export async function comebackCandidate(db: PrismaService, appointmentId: string, now: Date) {
  const visit = await reachableVisit(db, appointmentId, now);
  if (!visit?.customer?.email) return null;
  const { location, customer } = visit;
  if (!location.comebackEnabled || !location.onlineBookingEnabled) return null;
  const visits = await db.appointment.findMany({
    where: {
      customerId: customer.id,
      location: { organizationId: location.organizationId },
      ...TOOK_PLACE_WHERE,
    },
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    select: { id: true, startAt: true },
  });
  if (visits.at(-1)?.id !== visit.id) return null;
  const days = comebackAfter(
    visits.map((v) => v.startAt),
    location,
  );
  if (days === null) return null;
  return { visit, customer, dueAt: new Date(visit.startAt.getTime() + days * DAY_MS) };
}

const logger = new Logger('Comeback');

/** Queues "Pora wrócić" and the "Dawno Cię nie było" that no longer needs a first reminder. */
export async function queueComebacks(db: PrismaService, now: Date): Promise<number> {
  const locations = await db.location.findMany({
    where: {
      marketingRules: true,
      OR: [{ comebackEnabled: true, onlineBookingEnabled: true }, { winbackEnabled: true }],
    },
    orderBy: { id: 'asc' },
  });
  let queued = 0;
  for (const location of locations) {
    try {
      queued += await queueFor(db, location, now);
    } catch (error) {
      // One salon's trouble must not stop the others.
      logger.error(`Could not look through salon ${location.id}`, safeError(error));
    }
  }
  return queued;
}

async function queueFor(db: PrismaService, location: Location, now: Date): Promise<number> {
  const org: Prisma.AppointmentWhereInput = {
    location: { organizationId: location.organizationId },
    customer: {
      email: { not: null },
      anonymizedAt: null,
      consents: { some: { type: 'marketing', granted: true } },
    },
    ...TOOK_PLACE_WHERE,
  };
  // The longest break is a year, and a message is queued within a week after its day.
  const oldest = new Date(now.getTime() - (366 + REBOOK_WINDOW_DAYS) * DAY_MS);
  const away = await db.appointment.groupBy({
    by: ['customerId'],
    where: org,
    _max: { startAt: true },
    having: { startAt: { _max: { gt: oldest, lte: new Date(now.getTime() - DAY_MS) } } },
  });
  const ids = away.flatMap(({ customerId }) => customerId ?? []);
  const due: Record<typeof COMEBACK | typeof WINBACK, string[]> = {
    [COMEBACK]: [],
    [WINBACK]: [],
  };
  const lately = (at: number) =>
    at <= now.getTime() && at > now.getTime() - REBOOK_WINDOW_DAYS * DAY_MS;
  for (let i = 0; i < ids.length; i += 500) {
    const visits = await db.appointment.findMany({
      where: { ...org, customerId: { in: ids.slice(i, i + 500) } },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      select: { id: true, customerId: true, locationId: true, startAt: true, endAt: true },
    });
    const byClient = new Map<string | null, typeof visits>();
    for (const visit of visits)
      byClient.set(visit.customerId, [...(byClient.get(visit.customerId) ?? []), visit]);
    for (const list of byClient.values()) {
      const last = list.at(-1)!;
      if (last.locationId !== location.id) continue;
      if (location.comebackEnabled && location.onlineBookingEnabled) {
        const days = comebackAfter(
          list.map((v) => v.startAt),
          location,
        );
        if (days !== null && lately(last.startAt.getTime() + days * DAY_MS))
          due[COMEBACK].push(last.id);
      }
      if (location.winbackEnabled && lately(last.endAt.getTime() + location.winbackDays * DAY_MS))
        due[WINBACK].push(last.id);
    }
  }
  let queued = 0;
  for (const type of [COMEBACK, WINBACK] as const) {
    for (const id of await notQueuedYet(db, type, due[type])) {
      const visit =
        type === COMEBACK
          ? (await comebackCandidate(db, id, now))?.visit
          : await rebookCandidate(db, id, now, true);
      if (!visit?.customerId) continue;
      const { count } = await db.notificationOutbox.createMany({
        skipDuplicates: true,
        data: {
          type,
          dedupeKey: `${type}:${id}`,
          payload: { appointmentId: id },
          nextAttemptAt: await earliestMarketing(db, visit.customerId, location, now),
        },
      });
      queued += count;
    }
  }
  return queued;
}

/** The first time of each of the nearest days; with fewer days, later times an hour apart. */
export function nearestThree(slots: Slot[]): Slot[] {
  const free = [...slots].sort((a, b) => a.start.localeCompare(b.start));
  const picked: Slot[] = [];
  const far = (a: Slot, b: Slot) => Math.abs(Date.parse(a.start) - Date.parse(b.start));
  for (const fits of [
    (slot: Slot) => picked.every((other) => other.date !== slot.date),
    (slot: Slot) => picked.every((other) => far(slot, other) >= 60 * 60_000),
  ])
    for (const slot of free) if (picked.length < 3 && fits(slot)) picked.push(slot);
  return picked.sort((a, b) => a.start.localeCompare(b.start));
}

/** Null: the specialist has left or no longer does this service. */
async function freeTimes(availability: AvailabilityService, visit: Candidate['visit'], now: Date) {
  const from = localToday(now.getTime(), visit.location.timezone);
  try {
    const { slots } = await availability.forPublic(
      visit.location,
      {
        serviceId: visit.serviceId,
        staffId: visit.staffId,
        from,
        // The calendar answers about 31 days at most.
        to: addDays(from, 30),
      },
      { now: now.getTime() },
    );
    return nearestThree(slots);
  } catch (error) {
    if (error instanceof HttpException && error.getStatus() < 500) return null;
    throw error;
  }
}

/** [last visit, the specialist's free times] */
const WORDS: Record<Locale, readonly [string, string]> = {
  pl: ['Ostatnia wizyta: {ago}.', '{name} ma wolne:'],
  uk: ['Останній візит: {ago}.', '{name} має вільний час:'],
  ru: ['Последний визит: {ago}.', 'Свободное время у специалиста {name}:'],
  en: ['Your last visit: {ago}.', '{name} has free times:'],
  tr: ['Son ziyaretiniz: {ago}.', '{name} için boş saatler:'],
  sq: ['Vizita juaj e fundit: {ago}.', '{name} ka orare të lira:'],
  lt: ['Jūsų paskutinis vizitas: {ago}.', '{name} turi laisvų laikų:'],
  de: ['Ihr letzter Termin: {ago}.', '{name} hat freie Termine:'],
  fr: ['Votre dernier rendez-vous : {ago}.', '{name} a des disponibilités :'],
  es: ['Su última cita: {ago}.', '{name} tiene horas libres:'],
  it: ['Il suo ultimo appuntamento: {ago}.', '{name} ha orari liberi:'],
  pt: ['A sua última visita: {ago}.', '{name} tem horários livres:'],
  lv: ['Jūsu pēdējā vizīte: {ago}.', '{name} brīvie laiki:'],
  et: ['Teie viimane visiit: {ago}.', '{name} – vabad ajad:'],
  cs: ['Vaše poslední návštěva: {ago}.', '{name} má volno:'],
  sk: ['Vaša posledná návšteva: {ago}.', '{name} má voľno:'],
  nl: ['Je laatste afspraak: {ago}.', '{name} heeft vrije tijden:'],
  ro: ['Ultima dumneavoastră programare: {ago}.', '{name} are ore libere:'],
  bg: ['Последното ви посещение: {ago}.', '{name} има свободни часове:'],
  hr: ['Vaš zadnji termin: {ago}.', '{name} ima slobodne termine:'],
  sl: ['Vaš zadnji termin: {ago}.', '{name} ima proste termine:'],
  da: ['Dit seneste besøg: {ago}.', '{name} har ledige tider:'],
  sv: ['Ditt senaste besök: {ago}.', '{name} har lediga tider:'],
  fi: ['Viimeisin käyntisi: {ago}.', 'Vapaat ajat, {name}:'],
  el: ['Η τελευταία σας επίσκεψη: {ago}.', 'Ελεύθερες ώρες ({name}):'],
  hu: ['Legutóbbi látogatása: {ago}.', '{name} szabad időpontjai:'],
};

/** "4 tygodnie temu", "9 dni temu". */
function ago(tag: string, days: number) {
  const words = new Intl.RelativeTimeFormat(tag);
  return days < 14 ? words.format(-days, 'day') : words.format(-Math.round(days / 7), 'week');
}

function sentence(locale: Locale, tag: string, days: number) {
  if (locale !== 'pl') return WORDS[locale][0].replace('{ago}', () => ago(tag, days));
  // "Minęły 4 tygodnie."
  const [n, unit] = days < 14 ? [days, 'day'] : [Math.round(days / 7), 'week'];
  const verb = { one: 'Minął', few: 'Minęły' }[
    new Intl.PluralRules('pl').select(n) as 'one' | 'few'
  ];
  const amount = new Intl.NumberFormat('pl-PL', { style: 'unit', unit, unitDisplay: 'long' });
  return `${verb ?? 'Minęło'} ${amount.format(n)}.`;
}

export function renderComebackEmail(
  locale: Locale,
  input: {
    salonName: string;
    staffName: string;
    days: number;
    timeZone: string;
    times: { start: string; link: string }[];
    bookLink: string;
    unsubscribeLink: string;
  },
) {
  const tag = salonTag(LOCALE_TAGS[locale], input.timeZone);
  const when = new Intl.DateTimeFormat(tag, {
    timeZone: input.timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...clockParts(tag),
  });
  const actions = input.times.map(({ start, link }) => ({
    label: when.format(new Date(start)).replace(/[\u00a0\u202f]/g, ' '),
    url: link,
  }));
  const body = [
    sentence(locale, tag, input.days),
    ...(actions.length ? [WORDS[locale][1].replace('{name}', () => input.staffName)] : []),
  ].join(' ');
  const text = marketingText(
    locale,
    [body, ...actions.map((a) => `${a.label}:\n${a.url}`)].join('\n\n'),
    input.bookLink,
    input.unsubscribeLink,
  );
  return { subject: `${input.salonName}: ${body.replace(/[:.]$/, '')}`, text, body, actions };
}

/** The email as it is now; null = it should no longer go. */
export async function comebackMail(
  db: PrismaService,
  config: Pick<AppConfig, 'APP_WEB_URL' | 'JWT_ACCESS_SECRET'>,
  availability: AvailabilityService,
  appointmentId: string,
  now = new Date(),
): Promise<MailMessage[] | null> {
  const found = await comebackCandidate(db, appointmentId, now);
  if (!found) return null;
  const { visit, customer, dueAt } = found;
  const { location } = visit;
  if (now < dueAt) throw new Postponed(dueAt);
  const times = await freeTimes(availability, visit, now);
  if (times?.length === 0) {
    // Fully booked: tomorrow there may be a place; three months later it is out of date.
    if (now.getTime() > dueAt.getTime() + 90 * DAY_MS) return null;
    throw new Postponed(new Date(now.getTime() + DAY_MS));
  }
  const { locale } = customer;
  const web = `${config.APP_WEB_URL}/${locale}`;
  const link = (start?: string) => {
    const query = new URLSearchParams({
      ...(times ? { service: visit.serviceId, staff: visit.staffId } : {}),
      ...(start ? { start } : {}),
    }).toString();
    return `${web}/b/${location.slug}${query ? `?${query}` : ''}`;
  };
  const { subject, text, actions } = renderComebackEmail(locale, {
    salonName: location.name,
    staffName: visit.staff.displayName,
    days: Math.round((now.getTime() - visit.startAt.getTime()) / DAY_MS),
    timeZone: location.timezone,
    times: (times ?? []).map(({ start }) => ({ start, link: link(start) })),
    bookLink: link(),
    unsubscribeLink: `${web}/u/${encodeURIComponent(
      unsubscribeToken(config.JWT_ACCESS_SECRET, customer.id),
    )}`,
  });
  return [
    {
      to: customer.email!,
      subject,
      text,
      actions,
      lang: locale,
      senderName: location.name,
      ...(location.email ? { replyTo: location.email } : {}),
    },
  ];
}
