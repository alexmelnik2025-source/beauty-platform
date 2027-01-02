import { HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AppException } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import type { Location, Prisma } from '../generated/prisma/client';
import { shiftReminder } from '../reports/shift-reminders';
import { BUSY_STATUSES, type LocalInterval } from './slots';
import { isoWeekday, localToday, zonedToInstant } from './time';

type Week = (LocalInterval & { weekday: number })[];
type Change =
  | { kind: 'week'; before: Week; after: Week }
  | { kind: 'day'; date: string; before: LocalInterval[]; after: LocalInterval[] | null };

// As in staffSlots, touching shifts have no break and cleanup must fit too.
// Compare instants so a clock change or an end at 24:00 does not shorten a visit.
function ranges(rows: LocalInterval[], date: string, zone: string) {
  const merged: LocalInterval[] = [];
  for (const row of [...rows].sort((a, b) => a.startMinute - b.startMinute)) {
    const last = merged.at(-1);
    if (last && row.startMinute <= last.endMinute)
      last.endMinute = Math.max(last.endMinute, row.endMinute);
    else merged.push({ ...row });
  }
  return merged.map((row) => ({
    start: zonedToInstant(date, row.startMinute, zone),
    end: zonedToInstant(date, row.endMinute, zone),
  }));
}

export async function checkHours(
  tx: Prisma.TransactionClient,
  location: Location,
  staff: { id: string; userId: string | null },
  m: MembershipContext,
  actorUserId: string,
  change: Change,
  confirmation?: string,
) {
  const staffId = staff.id;
  const zone = location.timezone;
  const now = Date.now();
  const day = change.kind === 'day' ? change.date : undefined;
  const visits = await tx.appointment.findMany({
    where: {
      locationId: location.id,
      staffId,
      status: { in: BUSY_STATUSES },
      startAt: day
        ? {
            gte: new Date(Math.max(now, zonedToInstant(day, 0, zone))),
            lt: new Date(zonedToInstant(day, 1440, zone)),
          }
        : { gte: new Date(now) },
    },
    select: { id: true, startAt: true, endAt: true, blockedUntil: true },
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
  });
  if (!visits.length) return;

  const specialDates = new Set<string>();
  let usual: LocalInterval[] = [];
  if (change.kind === 'week') {
    const overrides = await tx.workingHoursOverride.findMany({
      where: { staffId, date: { gte: new Date(localToday(now, zone)) } },
      select: { date: true },
    });
    for (const { date } of overrides) specialDates.add(date.toISOString().slice(0, 10));
  } else if (!change.before.length || !change.after) {
    usual = await tx.workingHours.findMany({
      where: { staffId, weekday: isoWeekday(change.date) },
      select: { startMinute: true, endMinute: true },
      orderBy: { startMinute: 'asc' },
    });
  }

  function hours(date: string) {
    const weekday = isoWeekday(date);
    const before =
      change.kind === 'week'
        ? change.before.filter((r) => r.weekday === weekday)
        : change.before.length
          ? change.before
          : usual;
    const after =
      change.kind === 'week'
        ? change.after.filter((r) => r.weekday === weekday)
        : (change.after ?? usual);
    return { before: ranges(before, date, zone), after: ranges(after, date, zone) };
  }
  const byDate = new Map<string, ReturnType<typeof hours>>();
  const affected = visits.filter((visit) => {
    const date = localToday(+visit.startAt, zone);
    if (specialDates.has(date)) return false;
    const work = byDate.get(date) ?? hours(date);
    byDate.set(date, work);
    const fits = ({ start, end }: { start: number; end: number }) =>
      start <= +visit.startAt && +visit.blockedUntil <= end;
    return work.before.some(fits) && !work.after.some(fits);
  });
  if (!affected.length) return;

  const visible =
    (m.permissions.viewAllAppointments || staff.userId === actorUserId) &&
    !(await shiftReminder(tx, location, m, actorUserId));
  // Bind consent to this edit and the exact visits reviewed, including changes between requests.
  const confirmHours = createHash('sha256')
    .update(JSON.stringify([actorUserId, staffId, zone, visible, change, usual, affected]))
    .digest('hex');
  if (confirmation === confirmHours) return;
  throw new AppException(
    HttpStatus.CONFLICT,
    'APPOINTMENTS_IN_THE_WAY',
    'Visits fall outside the new working hours.',
    undefined,
    {
      confirmHours,
      ...(visible
        ? {
            affectedCount: affected.length,
            affectedVisits: affected.map(({ id, startAt, endAt }) => ({ id, startAt, endAt })),
          }
        : {}),
    },
  );
}
