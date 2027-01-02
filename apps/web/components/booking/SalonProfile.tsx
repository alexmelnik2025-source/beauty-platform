'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { openStatus, openStatusText, salonNow } from '@/lib/open-status';
import type { PublicLocation } from '@/lib/types';
import { addressText, clockText, salonTag, weekDays, type SalonAddress } from '@/lib/us';

/** Google Maps search for the salon's address; opens the maps app on phones. */
export function mapLink(salon: SalonAddress): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressText(salon))}`;
}

/**
 * Task 360: "Jak dojechać" — Google Maps directions to the salon (its app on phones, the site on a
 * computer); the salon's name goes with the address, so the maps find the right door.
 */
export function directionsLink(salon: SalonAddress & { name: string }): string {
  const address = salon.state
    ? [addressText(salon)]
    : [salon.addressLine, `${salon.postalCode ?? ''} ${salon.city}`.trim()];
  const destination = [salon.name, ...address].filter(Boolean).join(', ');
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}

// Some browsers silently substitute English weekdays for unsupported locales (e.g. sq-AL).
function useProfileLabels() {
  const { t, locale } = useI18n();
  const dayName = (weekday: number) => {
    const name = t.weekdays[weekday - 1]!;
    return ['en', 'tr', 'de'].includes(locale) ? name : name.toLowerCase();
  };
  return { t, locale, dayName };
}

/** Map link, description and opening hours — inside the folded "O salonie" on the booking page. */
export function SalonProfile({ salon }: { salon: PublicLocation }) {
  const { t, locale, dayName } = useProfileLabels();
  const tag = salonTag(locale, salon.timezone);
  const order = weekDays(salon.timezone);
  const days = [...(salon.openingHours ?? [])].sort(
    (a, b) => order.indexOf(a.weekday) - order.indexOf(b.weekday),
  );
  const { date, weekday: today } = useSalonNow(salon.timezone) ?? salonNow(salon.timezone);
  const hours = (intervals: { start: string; end: string }[]) =>
    intervals.length > 0
      ? intervals.map((i) => `${clockText(i.start, tag)}–${clockText(i.end, tag)}`).join(', ')
      : t.profile.closed;
  // Task 362: today's real hours (special days, vacations) instead of the weekly ones.
  const weeklyToday = days.find((d) => d.weekday === today);
  const todayHours =
    salon.todayHours && salon.todayHours.date === date
      ? { weekday: today, intervals: salon.todayHours.intervals }
      : weeklyToday;
  const open = hasHours(salon);

  return (
    <div className="salon-profile">
      <a className="small map-link" href={mapLink(salon)} target="_blank" rel="noopener noreferrer">
        {t.profile.map}
      </a>
      {salon.description ? <p className="salon-about small">{salon.description}</p> : null}
      {open ? (
        <details className="opening-hours small">
          <summary>
            <span>{t.profile.hours}</span>
            {todayHours ? (
              <span className="muted">
                {' · '}
                {t.profile.today} {hours(todayHours.intervals)}
              </span>
            ) : null}
          </summary>
          <table>
            <tbody>
              {days.map((d) => (
                <tr key={d.weekday} data-today={d.weekday === today ? 'true' : undefined}>
                  <th scope="row">{dayName(d.weekday)}</th>
                  <td>{hours(d.intervals)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </div>
  );
}

/** Whether the salon has any opening hours to show (weekly or today's). */
function hasHours(salon: PublicLocation): boolean {
  return (
    (salon.openingHours ?? []).some((d) => d.intervals.length > 0) ||
    Boolean(salon.todayHours?.intervals.length)
  );
}

/**
 * Task 362: "Otwarte · do 20:00" / "Zamknięte · otwarcie o 10:00". Task Q5: on the folded
 * "O salonie" line, so the client sees it without opening the salon's details.
 */
export function SalonOpenStatus({ salon }: { salon: PublicLocation }) {
  const { t, locale, dayName } = useProfileLabels();
  const now = useSalonNow(salon.timezone);
  if (!hasHours(salon) || !now) return null;
  const status = openStatus(salon.todayHours ?? null, salon.openingHours ?? [], now);
  return (
    <span className="open-status small" data-open={status.kind === 'open' ? 'true' : 'false'}>
      {openStatusText(status, t.profile, dayName, salonTag(locale, salon.timezone))}
    </span>
  );
}

/** Refresh both the status and the expanded schedule in the salon's time zone. */
function useSalonNow(timezone: string) {
  const [now, setNow] = useState<ReturnType<typeof salonNow> | null>(null);
  useEffect(() => {
    const update = () => setNow(salonNow(timezone));
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, [timezone]);
  return now;
}
