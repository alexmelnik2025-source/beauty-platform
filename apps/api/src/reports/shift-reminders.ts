import { z } from 'zod';
import type { NotificationData } from '../common/system.responses';
import { forbidden, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import type { Location, Prisma } from '../generated/prisma/client';
import { localDateSchema } from '../scheduling/scheduling.schemas';
import { addDays, instantToLocal, localToday } from '../scheduling/time';
import { staffSettles } from './settlement-mode';
import { readShifts, settlementConflict } from './settlement';

export const HALF_HOUR = 30 * 60_000;
export const reminderActionSchema = z.strictObject({
  date: localDateSchema,
  staffId: z.uuid(),
  action: z.enum(['snooze', 'unlock']),
});
export type ReminderAction = z.infer<typeof reminderActionSchema>;

export type Site = Pick<Location, 'id' | 'country' | 'timezone' | 'settlementMode' | 'countCash'>;

export async function pendingShifts(
  db: Prisma.TransactionClient,
  location: Site,
  date: string,
  userId?: string,
) {
  const { day, ends } = await readShifts(db, location, date, userId);
  const pending = day.staff.filter((s) => !s.settled && ends.has(s.id));
  const states = pending.length
    ? await db.shiftReminder.findMany({
        where: {
          locationId: location.id,
          date: new Date(date),
          staffId: { in: pending.map((s) => s.id) },
        },
      })
    : [];
  const byId = new Map(states.map((r) => [r.staffId, r]));
  return {
    day,
    pending: pending.map((row) => ({ row, ...ends.get(row.id)!, state: byId.get(row.id) })),
  };
}

type Pending = Awaited<ReturnType<typeof pendingShifts>>['pending'][number];
function due(shift: Pending, now: number) {
  return (
    now >= shift.end + HALF_HOUR && (!shift.state?.snoozedUntil || +shift.state.snoozedUntil <= now)
  );
}
/** Only "required" refuses the rest of the schedule; a reminder never does. */
export function blocked(location: Site, shift: Pending, now: number) {
  return (
    location.settlementMode === 'required' &&
    !!shift.userId &&
    !shift.state?.unlockedAt &&
    due(shift, now)
  );
}

export async function ownerDay(
  db: Prisma.TransactionClient,
  location: Site,
  date: string,
  now: number,
) {
  const { day, pending } = await pendingShifts(db, location, date);
  for (const shift of pending) if (blocked(location, shift, now)) shift.row.canUnlock = true;
  return day;
}

// The date being browsed never determines whether yesterday has been settled.
// This is what the server refuses, and the full-screen reminder of apps from before the three
// modes. They cannot close it for good, so a salon with closable reminders does not send it.
export async function shiftReminder(
  db: Prisma.TransactionClient,
  location: Site,
  m: MembershipContext,
  userId: string,
  includeEvening = false,
  now = Date.now(),
) {
  if (location.settlementMode !== 'required' || m.role !== 'staff' || m.access === 'reception')
    return;
  const today = localToday(now, location.timezone);
  const yesterday = addDays(today, -1);
  for (const date of includeEvening ? [yesterday, today] : [yesterday]) {
    const { pending } = await pendingShifts(db, location, date, userId);
    const locked = date === yesterday;
    const shift = pending.find((s) => (locked ? blocked(location, s, now) : due(s, now)));
    if (shift)
      return {
        date,
        staffId: shift.row.id,
        locked,
        canSnooze: !locked && !shift.state?.snoozedUntil,
        end: instantToLocal(shift.end, location.timezone).time,
        visits: shift.row.visits.length,
        missing: shift.row.missing,
      };
  }
}

export async function changeReminder(
  db: Prisma.TransactionClient,
  location: Site,
  m: MembershipContext,
  userId: string,
  input: ReminderAction,
  now = Date.now(),
) {
  const { date, staffId, action } = input;
  const unlock = action === 'unlock';
  if (
    location.settlementMode !== 'required' ||
    m.access === 'reception' ||
    m.role !== (unlock ? 'owner' : 'staff')
  )
    throw forbidden();
  const today = localToday(now, location.timezone);
  if (date !== (unlock ? addDays(today, -1) : today)) throw settlementConflict();
  const { pending } = await pendingShifts(db, location, date, unlock ? undefined : userId);
  const shift = pending.find((s) => s.row.id === staffId);
  if (!shift) throw notFound('Shift');
  const key = { locationId: location.id, date: new Date(date), staffId };
  if (unlock) {
    if (!blocked(location, shift, now)) throw settlementConflict();
    const data = { unlockedAt: new Date(now), unlockedByUserId: userId };
    await db.shiftReminder.upsert({
      where: { locationId_date_staffId: key },
      create: { ...key, ...data },
      update: data,
    });
  } else {
    if (!due(shift, now) || shift.state?.snoozedUntil) throw settlementConflict();
    const { count } = await db.shiftReminder.createMany({
      data: [{ ...key, snoozedUntil: new Date(now + HALF_HOUR) }],
      skipDuplicates: true,
    });
    if (!count) throw settlementConflict();
  }
}

// The push worker can retry for an hour. Recheck access, mode and the CO2 confirmation
// before sending an older feed item to a device.
export async function reminderStillPending(
  db: Prisma.TransactionClient,
  userId: string,
  data: unknown,
) {
  const { shift, date, locationId } = data as NotificationData;
  if (!shift) return false;
  const location = await db.location.findUnique({
    where: { id: locationId },
    select: {
      id: true,
      organizationId: true,
      country: true,
      timezone: true,
      settlementMode: true,
      countCash: true,
    },
  });
  if (!location || !staffSettles(location)) return false;
  const manager = shift.kind === 'manager';
  const member = await db.membership.findFirst({
    where: {
      organizationId: location.organizationId,
      userId,
      status: 'active',
      OR: manager
        ? [{ role: 'owner' }, { role: 'manager', locations: { some: { locationId } } }]
        : [
            {
              role: 'staff',
              staffAccess: { not: 'reception' },
              locations: { some: { locationId } },
            },
          ],
    },
    select: { id: true },
  });
  if (!member) return false;
  const { pending } = await pendingShifts(db, location, date, manager ? undefined : userId);
  const target = pending.find((s) => s.row.id === shift.staffId);
  return (
    !!target && (manager || !target.state?.snoozedUntil || +target.state.snoozedUntil <= Date.now())
  );
}
