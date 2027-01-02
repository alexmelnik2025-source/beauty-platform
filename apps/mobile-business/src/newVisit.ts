import { clockText, typedClock } from './american';
import { serverNow } from './serverClock';
import {
  ApiError,
  type Availability,
  type Calendar,
  type Locale,
  type NewAppointment,
  type PermissionCatalog,
  type ServiceList,
  type StaffList,
} from './api';
import { moneyLocale } from './money';
import { localToIso } from './blocks';
import { clock, freeRanges, gridItems, minutes } from './calendarTouch';
import { addDays, amountDigits, isScheduleDate, salonFormatter } from './day';
import { normalizePhone } from './phone';
import type { PaymentMethod } from './payment';
import type { NewVisitPreset } from './waitlist';

/**
 * "New visit" in the business app (task 17a): the salon books a client who phoned or came in,
 * with the same rules as the web calendar. No React Native here — tested in Vitest
 * (test/newVisit.test.ts). The server checks every right and time again.
 */

export type MyRights = PermissionCatalog['me'];

function hasStaffId(id: unknown): boolean {
  return typeof id === 'string' && id.trim().length > 0;
}

/**
 * May this person add visits at all? An owner or manager — always; a specialist with
 * "creates own visits" — only when they are one of the salon's specialists; reception (or whoever
 * may change everyone's visits) — also without a specialist's profile.
 */
export function mayAddVisits(me: MyRights, mineId: string | null): boolean {
  if (me.role !== 'staff') return true;
  return (
    me.permissions.manageAllAppointments ||
    (hasStaffId(mineId) && me.permissions.createOwnAppointments)
  );
}

/** Rights in one specialist's column: the own one, or a colleague's with "changes others' visits". */
export function mayInColumn(
  me: MyRights | null,
  mineId: string | null,
  staffId: string | null | undefined,
  own: 'createOwnAppointments' | 'changeOwnAppointments',
): boolean {
  if (!me) return false;
  if (me.role !== 'staff') return true;
  return !!staffId && staffId === mineId
    ? me.permissions[own]
    : me.permissions.manageAllAppointments;
}

/** An owner or manager looks the client up in the salon's base; a specialist types a new one. */
export function maySearchClients(me: MyRights): boolean {
  return me.role !== 'staff';
}

/** Services the salon still offers, in the salon's order. */
export function activeServices(services: ServiceList): ServiceList {
  if (!Array.isArray(services)) return [];
  return services
    .filter(
      (s) =>
        s?.active &&
        Number.isFinite(s.durationMinutes) &&
        s.durationMinutes > 0 &&
        Array.isArray(s.staffIds) &&
        s.staffIds.some(hasStaffId),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/** Zloty prices read "120 zł" in every language, as in the client app. */
export function priceLocale(currency: string, locale: Locale): Locale {
  return moneyLocale(currency, 'en') === 'en' ? locale : 'pl';
}

/** "120 zł" in the list of services: whole amounts without the cents. */
export function shortPrice(grosze: number, currency: string, locale: Locale): string {
  if (!Number.isSafeInteger(grosze) || grosze < 0 || !/^[a-z]{3}$/i.test(currency)) return '';
  return new Intl.NumberFormat(moneyLocale(currency, locale), {
    style: 'currency',
    currency,
    ...amountDigits(grosze),
  }).format(grosze / 100);
}

/**
 * Who can do the service for this person: everyone active who performs it for an owner,
 * a manager or a specialist allowed to manage all visits; otherwise only themselves.
 */
export function staffForService(
  staff: StaffList,
  serviceId: string,
  me: MyRights,
  mineId: string | null,
): StaffList {
  if (!Array.isArray(staff)) return [];
  const who = staff
    .filter(
      (s) =>
        s?.active &&
        hasStaffId(s.id) &&
        Array.isArray(s.serviceIds) &&
        s.serviceIds.includes(serviceId),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (me.role !== 'staff' || me.permissions.manageAllAppointments) return who;
  return who.filter((s) => s.id === mineId);
}

/** The free start times of one specialist on one day: [{ time: "09:15", start: ISO }]. */
export function freeTimes(
  availability: Availability,
  staffId: string,
  date: string,
): { time: string; start: string; label?: string; handy?: boolean }[] {
  if (!hasStaffId(staffId) || !Array.isArray(availability?.slots)) return [];
  // Rescheduling can supply just the slots. Service availability must include a valid duration.
  const slotsOnly = !(
    'serviceId' in availability ||
    'timezone' in availability ||
    'durationMinutes' in availability
  );
  if (
    !slotsOnly &&
    (!Number.isFinite(availability.durationMinutes) || availability.durationMinutes <= 0)
  )
    return [];
  const slots = availability.slots
    .filter(
      (s) =>
        s?.date === date &&
        Array.isArray(s.staffIds) &&
        s.staffIds.includes(staffId) &&
        typeof s.time === 'string' &&
        /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s.time) &&
        typeof s.start === 'string' &&
        Number.isFinite(Date.parse(s.start)),
    )
    .map((s) => ({ time: s.time, start: s.start, ...(s.handy ? { handy: true } : {}) }))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  if (!slots.length || !availability.timezone || !isScheduleDate(date)) return slots;
  const zone = availability.timezone;
  const clock = salonFormatter(zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (!clock) return slots;
  // The API can offer just one occurrence of a repeated hour. Its offset still matters.
  const midnight = Date.parse(localToIso(date, '00:00', zone));
  const nextMidnight = Date.parse(localToIso(date, '24:00', zone));
  const rollback = nextMidnight - midnight - 86_400_000;
  if (rollback <= 0) return slots;
  const offset = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' });
  return slots.map((slot) => {
    const instant = Date.parse(slot.start);
    if (
      clock.format(instant - rollback) !== slot.time &&
      clock.format(instant + rollback) !== slot.time
    )
      return slot;
    const suffix = offset
      .formatToParts(instant)
      .find((part) => part.type === 'timeZoneName')!.value;
    return { ...slot, label: clockText(`${slot.time} (${suffix})`) };
  });
}

/**
 * Why a service does not fit at the time held in the calendar: how many minutes are missing
 * before the end of the shift or the next visit or block. Null = the time itself is not free.
 */
export function slotShortage(
  calendar: Calendar,
  staffId: string,
  date: string,
  time: string,
  durationMinutes: number,
): { missing: number; until: string; endOfShift: boolean } | null {
  if (!hasStaffId(staffId) || !Array.isArray(calendar?.staff)) return null;
  const member = calendar.staff.find((s) => s?.id === staffId);
  if (!Array.isArray(member?.days)) return null;
  const intervals = member.days.find((d) => d?.date === date)?.intervals;
  if (
    !Array.isArray(intervals) ||
    !intervals.length ||
    !Array.isArray(calendar.appointments) ||
    !calendar.location?.timezone
  )
    return null;
  const shifts = intervals.map((i) => ({ start: minutes(i.start), end: minutes(i.end) }));
  const start = minutes(time);
  const free = freeRanges(shifts, gridItems(calendar, date, staffId, '', ''), 1).find(
    (gap) => gap.start <= start && start < gap.end,
  );
  if (!free || start + durationMinutes <= free.end) return null;
  return {
    missing: start + durationMinutes - free.end,
    until: clockText(clock(free.end)),
    endOfShift: free.end === Math.max(...shifts.map((shift) => shift.end)),
  };
}

/** Up to two free times next to the wanted one: the closest earlier ones, otherwise later. */
export function timesNear<T extends { time: string }>(
  times: T[],
  wanted: string,
): { earlier: boolean; times: T[] } {
  const earlier = times.filter((slot) => slot.time < wanted).slice(-2);
  return earlier.length
    ? { earlier: true, times: earlier }
    : { earlier: false, times: times.filter((slot) => slot.time > wanted).slice(0, 2) };
}

/** What was typed in the client search starts the new client: a phone, an email or a name. */
export function newClientFrom(query: string): Partial<ClientForm> {
  const text = query.trim();
  if (text.includes('@')) return { email: text };
  return /^[+\d][\d\s().-]*$/.test(text) ? { phone: text } : { name: text };
}

/**
 * A salon-local date and time ("2026-11-03", "14:35") as an ISO instant, in the salon's time
 * zone (not the phone's). Used for a walk-in entered afterwards; summer time is handled.
 */
export function localToInstant(date: string, time: string, timeZone: string): string {
  return new Date(localToIso(date, time, timeZone)).toISOString();
}

/** "9:5", "0935", "09.35" → "09:35"; null when it is not a time on a 5-minute mark. */
export function parseTime(input: string): string | null {
  const match = /^(\d{1,2})[:.]?(\d{2})$/.exec(input.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59 || minutes % 5 !== 0) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** What a person typed as a time, also "2:35 PM" in a salon in the USA. */
export const readTime = (input: string) => parseTime(typedClock(input));

/** A walk-in entered afterwards may be from today or yesterday (salon time), as on the web. */
export function walkInDays(today: string): string[] {
  return [today, addDays(today, -1)];
}

export interface ClientForm {
  name: string;
  phone: string;
  email: string;
}

export type ClientProblem = 'name' | 'phone' | 'email';

/** A new client ready to send, or the first thing to fix (before asking the server). */
export function checkNewClient(
  form: ClientForm,
  /** The salon's country code, for a number typed without one. */
  dial: string,
):
  | { ok: true; customer: { name: string; phone: string; email?: string } }
  | { ok: false; problem: ClientProblem } {
  const name = form.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 100) return { ok: false, problem: 'name' };
  const phone = normalizePhone(form.phone, dial);
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) return { ok: false, problem: 'phone' };
  const email = form.email.trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, problem: 'email' };
  return { ok: true, customer: email ? { name, phone, email } : { name, phone } };
}

/** The request body: an existing client by id, or a new one; a walk-in afterwards as "came". */
export function newAppointmentBody(input: {
  skipConfirmation?: boolean;
  allowOutsideHours?: boolean;
  serviceId: string;
  staffId: string;
  start: string;
  client: { id: string } | { name: string; phone: string; email?: string };
  /** Language of the client's emails (the language of the app for a new client). */
  locale: Locale;
  note: string;
  /** `dueGrosze`: USA, the sum with sales tax that was shown; the server refuses another one. */
  walkIn: { paid: boolean; method?: PaymentMethod | null; dueGrosze?: number } | null;
}): NewAppointment {
  const body: NewAppointment = {
    serviceId: input.serviceId,
    staffId: input.staffId,
    start: input.start,
  };
  if (input.skipConfirmation && !input.walkIn) body.skipConfirmation = true;
  if (input.allowOutsideHours && !input.walkIn) body.allowOutsideHours = true;
  if ('id' in input.client) body.customerId = input.client.id;
  else body.customer = { ...input.client, locale: input.locale };
  const note = input.note.trim();
  if (note) body.note = note.slice(0, 500);
  if (input.walkIn) {
    body.alreadyHappened = true;
    if (input.walkIn.paid) {
      body.paid = true;
      if (input.walkIn.method) body.paymentMethod = input.walkIn.method;
      if (input.walkIn.dueGrosze !== undefined) body.dueGrosze = input.walkIn.dueGrosze;
    }
  }
  return body;
}

/** After a lost create response, check the salon calendar before repeating the write. */
export function findSubmittedVisit(visits: Calendar['appointments'], body: NewAppointment) {
  const start = Date.parse(body.start);
  let incomplete = false;
  const saved = visits.find((visit) => {
    const instant = Date.parse(visit?.start);
    if (!Number.isFinite(instant)) {
      incomplete = true;
      return false;
    }
    if (
      instant !== start ||
      (visit.staff?.id && visit.staff.id !== body.staffId) ||
      (visit.service?.id && visit.service.id !== body.serviceId)
    )
      return false;
    const customer = visit.customer;
    if (
      !visit.staff?.id ||
      !visit.service?.id ||
      !customer ||
      (body.customerId && !customer.id) ||
      (body.customer &&
        (!customer.name ||
          customer.phone === undefined ||
          (body.customer.email && customer.email === undefined))) ||
      (body.paid && visit.paidAt === undefined) ||
      !visit.source ||
      !visit.status ||
      visit.note === undefined ||
      visit.paymentMethod === undefined
    ) {
      incomplete = true;
      return false;
    }
    const sameClient = body.customerId
      ? customer.id === body.customerId
      : body.customer &&
        customer.phone === body.customer.phone &&
        customer.name === body.customer.name &&
        (!body.customer.email || customer.email === body.customer.email);
    return (
      sameClient &&
      visit.source === 'manual' &&
      visit.status === (body.alreadyHappened ? 'completed' : 'confirmed') &&
      visit.note === (body.note ?? null) &&
      Boolean(visit.paidAt) === Boolean(body.paid) &&
      visit.paymentMethod === (body.paymentMethod ?? null)
    );
  });
  // An inconclusive read must not authorize another POST after a lost response.
  if (!saved && incomplete) throw new Error('Incomplete calendar confirmation');
  return saved;
}

/** Which message the screen shows when the server says no. */
export type CreateProblem =
  'taken' | 'outsideHours' | 'past' | 'tooLongAgo' | 'notStarted' | 'forbidden' | 'other';

export function createProblem(error: unknown): CreateProblem {
  if (!(error instanceof ApiError)) return 'other';
  switch (error.code) {
    case 'SLOT_TAKEN':
      return 'taken';
    case 'OUTSIDE_WORKING_HOURS':
      return 'outsideHours';
    case 'IN_THE_PAST':
      return 'past';
    case 'TOO_LONG_AGO':
      return 'tooLongAgo';
    case 'NOT_STARTED':
      return 'notStarted';
  }
  return error.status === 403 ? 'forbidden' : 'other';
}

/**
 * Move and cancel in the visit card (task 17b): a confirmed visit that has not started yet,
 * for someone who may change it (the same rule as "came / did not come").
 */
export function mayMoveOrCancel(
  visit: { status: string; start: string },
  canChange: boolean,
  now = serverNow(),
): boolean {
  return canChange && visit.status === 'confirmed' && Date.parse(visit.start) > now;
}

/** The cancel reason the client reads: 1–300 characters, or null when it is empty. */
export function cancelReason(input: string): string | null {
  const reason = input.trim().replace(/\s+/g, ' ');
  return reason ? reason.slice(0, 300) : null;
}

/**
 * "Umów ponownie" in the visit card (task 223): a new visit for the same client, service and
 * specialist, from today at the earliest (or the visit's own day, if it is later), the same
 * time suggested. Null for a visit without a client (a walk-in).
 */
export function presetFromVisit(
  visit: {
    date: string;
    time: string;
    service: { id: string };
    staff: { id: string };
    customer: { id: string; name: string; phone: string | null } | null;
  },
  today: string,
): NewVisitPreset | null {
  if (!visit.customer) return null;
  return {
    serviceId: visit.service.id,
    staffId: visit.staff.id,
    date: visit.date > today ? visit.date : today,
    client: { name: '', phone: '', email: '' },
    customer: { id: visit.customer.id, name: visit.customer.name, phone: visit.customer.phone },
    time: visit.time,
  };
}

/** N11: "Powtórz" — the same service and specialist for the client, the day is still to choose. */
export function presetForClient(
  visit: { service: { id: string }; staff: { id: string } },
  customer: { id: string; name: string; phone: string | null },
  today: string,
): NewVisitPreset {
  const { id, name, phone } = customer;
  return {
    serviceId: visit.service.id,
    staffId: visit.staff.id,
    date: today,
    client: { name: '', phone: '', email: '' },
    customer: { id, name, phone },
  };
}

/** May "Umów ponownie" be offered for this visit (it has a client and was really booked)? */
export function mayBookAgain(
  visit: { status: string; customer: unknown },
  canAdd: boolean,
): boolean {
  return canAdd && visit.customer !== null && visit.status !== 'held' && visit.status !== 'expired';
}

/** Show only the first failed field from a save, never an untouched draft. */
export function clientFieldProblem(
  attempt: number,
  problem: ClientProblem | 'client' | 'time' | null,
) {
  if (!attempt || !problem || problem === 'time') return null;
  return { field: problem === 'client' ? 'name' : problem, problem };
}

/** Only map errors that refer to editable new-client fields. */
export function newClientErrorField(error: unknown): ClientProblem | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === 'CUSTOMER_EMAIL_EXISTS') return 'email';
  if (error.code === 'CUSTOMER_PHONE_EXISTS') return 'phone';
  if (error.code !== 'VALIDATION_ERROR') return null;
  switch (error.details[0]?.path) {
    case 'customer.name':
      return 'name';
    case 'customer.email':
    case 'email':
      return 'email';
    case 'customer.phone':
    case 'phone':
      return 'phone';
    default:
      return null;
  }
}
