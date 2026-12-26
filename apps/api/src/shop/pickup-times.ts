import { AppException } from '../common/app-exception';
import type { Location, Prisma } from '../generated/prisma/client';
import {
  addDays,
  datesBetween,
  instantToLocal,
  isSupportedInstant,
  isoWeekday,
  localToday,
  zonedToInstant,
} from '../scheduling/time';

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
  const days = datesBetween(first, last)
    .map((date) => {
      const weekday = isoWeekday(date);
      const shifts = staff
        .map(({ workingHours, overrides, timeOff }) => {
          const special = overrides.filter((o) => o.date.toISOString().slice(0, 10) === date);
          const hours = special.length
            ? special
            : workingHours.filter((h) => h.weekday === weekday);
          return { hours, timeOff };
        })
        .filter((s) => s.hours.length);
      const slots: { time: string; pickupAt: string }[] = [];
      if (!shifts.length) return { date, slots };

      // Work hours are local, but closures and leave are real instants. During the
      // repeated hour only the first available occurrence of each label is offered.
      const seen = new Set<number>();
      const start = zonedToInstant(date, 0, timezone);
      const end = zonedToInstant(addDays(date, 1), 0, timezone);
      for (let instant = start; instant < end; instant += 15 * 60_000) {
        if (instant < now + lead) continue;
        const { minute, time } = instantToLocal(instant, timezone);
        if (seen.has(minute) || blocks.some((b) => +b.startAt <= instant && instant < +b.endAt))
          continue;
        const open = shifts.some(
          ({ hours, timeOff }) =>
            hours.some((h) => h.startMinute <= minute && minute < h.endMinute) &&
            !timeOff.some((t) => +t.startsAt <= instant && instant < +t.endsAt),
        );
        if (!open) continue;
        seen.add(minute);
        slots.push({ time, pickupAt: new Date(instant).toISOString() });
      }
      return { date, slots };
    })
    .filter((day) => day.slots.length);
  if (at && !days[0]?.slots.some((slot) => slot.pickupAt === at.toISOString())) throw invalid();
  return { timezone, days };
}
