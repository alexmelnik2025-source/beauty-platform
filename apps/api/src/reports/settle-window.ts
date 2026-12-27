import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import {
  addDays,
  instantToLocal,
  isoWeekday,
  localToday,
  zonedToInstant,
} from '../scheduling/time';
import { staffSettles } from './settlement-mode';
import { blocked, pendingShifts, type Site } from './shift-reminders';

/** How far back the last worked day is looked for, so a day off does not hide it. */
const LOOKBACK_DAYS = 7;

/** When the working hours of the day end; the visits may end later or earlier. */
async function shiftEnd(
  db: Prisma.TransactionClient,
  staffId: string,
  date: string,
  timezone: string,
) {
  const select = { endMinute: true } as const;
  const [special, weekly] = await Promise.all([
    db.workingHoursOverride.findMany({ where: { staffId, date: new Date(date) }, select }),
    db.workingHours.findMany({ where: { staffId, weekday: isoWeekday(date) }, select }),
  ]);
  const hours = special.length ? special : weekly;
  return Math.max(-Infinity, ...hours.map((h) => zonedToInstant(date, h.endMinute, timezone)));
}

type SettleWindow = {
  date: string;
  staffId: string;
  required: boolean;
  missing: number;
  missingGrosze: number;
};

/**
 * The day the specialist is asked to settle in a window of the app: the last worked day before
 * today, else today once both the working hours and the last visit are over. `required` windows
 * cannot be closed. What the server itself refuses is decided by shiftReminder, not here.
 */
export async function settleWindow(
  db: Prisma.TransactionClient,
  location: Site,
  m: MembershipContext,
  userId: string,
  now = Date.now(),
): Promise<SettleWindow | undefined> {
  if (!staffSettles(location) || m.role !== 'staff' || m.access === 'reception') return;
  const { id: locationId, timezone, settlementMode } = location;
  const today = localToday(now, timezone);
  const previous = await db.appointment.findFirst({
    where: {
      locationId,
      staff: { userId },
      status: { in: ['confirmed', 'completed'] },
      startAt: {
        gte: new Date(zonedToInstant(addDays(today, -LOOKBACK_DAYS), 0, timezone)),
        lt: new Date(zonedToInstant(today, 0, timezone)),
      },
    },
    orderBy: { startAt: 'desc' },
    select: { startAt: true },
  });
  const dates = previous ? [instantToLocal(+previous.startAt, timezone).date, today] : [today];
  let closable: SettleWindow | undefined;
  for (const date of dates) {
    const { pending } = await pendingShifts(db, location, date, userId);
    for (const shift of pending) {
      const end = Math.max(shift.end, await shiftEnd(db, shift.row.id, date, timezone));
      if (now < end) continue;
      // Without the right to change visits nothing can be marked: only a schedule the server
      // has already blocked is explained.
      const stopped = date === addDays(today, -1) && blocked(location, shift, now);
      if (!m.permissions.changeOwnAppointments && !stopped) continue;
      const missing = shift.row.visits.filter((v) => !v.marked);
      const window = {
        date,
        staffId: shift.row.id,
        required: settlementMode === 'required' && !shift.state?.unlockedAt,
        missing: missing.length,
        missingGrosze: missing.reduce((sum, v) => sum + v.dueGrosze, 0),
      };
      // A day the owner released must not hide one that has to be settled.
      if (window.required) return window;
      closable ??= window;
    }
  }
  return closable;
}
