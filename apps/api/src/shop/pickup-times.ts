import { AppException } from '../common/app-exception';
import type { Location, Prisma } from '../generated/prisma/client';
import {
  addDays,
  datesBetween,
  instantToLocal,
  isSupportedInstant,
  localToday,
  parseClock,
  zonedToInstant,
} from '../scheduling/time';
import { hoursOn } from '../scheduling/today-hours';

const lead = 30 * 60_000;
const invalid = () => new AppException(409, 'INVALID_PICKUP_TIME', 'Choose another pickup time');

// An arrival is not an appointment. Use the same opening hours as the salon page,
// including exceptional shifts, holidays and closures, regardless of booked visits.
export async function pickupTimes(db: Prisma.TransactionClient, salon: Location, at?: Date) {
  const { timezone, id: locationId } = salon;
  const now = Date.now();
  const today = localToday(now, timezone);
  if (at && (!isSupportedInstant(+at) || +at < now + lead)) throw invalid();
  const first = at ? localToday(+at, timezone) : today;
  const last = at ? first : addDays(today, Math.min(13, salon.bookingHorizonDays));
  if (first > addDays(today, salon.bookingHorizonDays)) throw invalid();
  const from = new Date(zonedToInstant(first, 0, timezone));
  const to = new Date(zonedToInstant(addDays(last, 1), 0, timezone));
  const [staff, blocks] = await Promise.all([
    db.staffMember.findMany({
      where: { locationId, active: true, services: { some: { service: { active: true } } } },
      select: {
        workingHours: true,
        overrides: { where: { date: { gte: new Date(first), lte: new Date(last) } } },
        timeOff: { where: { startsAt: { lt: to }, endsAt: { gt: from } } },
      },
    }),
    db.timeBlock.findMany({
      where: {
        locationId,
        deletedAt: null,
        staffId: null,
        startAt: { lt: to },
        endAt: { gt: from },
      },
      select: { startAt: true, endAt: true },
    }),
  ]);
  const closed = blocks.map((b) => ({ start: +b.startAt, end: +b.endAt }));
  const days = datesBetween(first, last)
    .map((date) => {
      const intervals = hoursOn(
        date,
        timezone,
        staff.map((s) => ({
          weekly: s.workingHours,
          overrides: s.overrides.filter((o) => o.date.toISOString().slice(0, 10) === date),
          off: s.timeOff.map((t) => ({ start: +t.startsAt, end: +t.endsAt })),
        })),
        closed,
      );
      const slots: { time: string; pickupAt: string }[] = [];
      for (const interval of intervals) {
        const end = parseClock(interval.end)!;
        for (
          let minute = Math.ceil(parseClock(interval.start)! / 15) * 15;
          minute < end;
          minute += 15
        ) {
          const instant = zonedToInstant(date, minute, timezone);
          const local = instantToLocal(instant, timezone);
          if (instant >= now + lead && local.minute === minute && local.date === date)
            slots.push({ time: local.time, pickupAt: new Date(instant).toISOString() });
        }
      }
      return { date, slots };
    })
    .filter((day) => day.slots.length);
  if (at && !days[0]?.slots.some((slot) => slot.pickupAt === at.toISOString())) throw invalid();
  return { timezone, days };
}
