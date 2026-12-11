import type { Calendar, ServiceList } from './api';
import { freeRanges, gridItems, minutes, skippedMinutes } from './calendarTouch';
import { activeServices } from './newVisit';
import { timeIn, todayIn } from './day';

type Visit = Calendar['appointments'][number];

export function overview(
  visits: Visit[],
  date: string,
  finance: boolean,
  ownStaff?: string | null,
) {
  const booked = visits.filter(
    (v) => v.date === date && !['cancelled', 'expired', 'held'].includes(v.status),
  );
  const arrived = booked.filter((v) => v.status === 'completed' || !!v.paidAt);
  const own = booked.filter((v) => ownStaff === undefined || v.staff?.id === ownStaff);
  const visible = finance && ownStaff !== null && own.every((v) => v.priceGrosze != null);
  return {
    visits: booked.length,
    clients: new Set(booked.flatMap((v) => (v.customer ? [v.customer.id] : []))).size,
    arrived: arrived.length,
    expected: visible ? own.reduce((sum, v) => sum + v.priceGrosze!, 0) : null,
    earned: visible
      ? own.reduce(
          (sum, v) =>
            sum +
            (v.status === 'completed' || v.paidAt ? v.priceGrosze! - (v.discountGrosze ?? 0) : 0),
          0,
        )
      : null,
  };
}

export function dayWindows(
  cal: Calendar,
  services: ServiceList,
  date: string,
  staffId: string | null,
  now: Date,
) {
  const zone = cal.location.timezone;
  const today = todayIn(zone, now);
  if (date < today) return [];
  const start =
    date === today
      ? minutes(timeIn(now.toISOString(), zone)) +
        Number(now.getSeconds() > 0 || now.getMilliseconds() > 0)
      : 0;
  const catalog = activeServices(services);
  const skipped = skippedMinutes(date, zone);
  return cal.staff.flatMap((person) => {
    if (staffId && staffId !== person.id) return [];
    const shortest = Math.min(
      ...catalog.filter((s) => s.staffIds.includes(person.id)).map((s) => s.durationMinutes),
    );
    const shifts = (person.days.find((d) => d.date === date)?.intervals ?? []).map((i) => ({
      start: Math.max(start, minutes(i.start)),
      end: minutes(i.end),
    }));
    const busy = gridItems(cal, date, person.id, '', '');
    return freeRanges(shifts, skipped ? [...busy, skipped] : busy, 1)
      .filter((gap) => gap.end - gap.start >= shortest)
      .map((gap) => ({ ...gap, staffId: person.id, name: person.displayName }));
  });
}
