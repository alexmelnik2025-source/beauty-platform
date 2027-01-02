import { headers } from 'next/headers';
import { cache } from 'react';
import {
  DAYS_AHEAD,
  TIMES_SHOWN,
  artistPage,
  type Artist,
  type ArtistView,
  type GoneView,
  type NearestTimes,
} from './artist';
import { addDays, todayIn } from './time';
import type { PublicLocation, Slot } from './types';

/**
 * Everything the page of a specialist reads from the server (server components only). Read anew
 * for every visit: a free time, a price or a specialist who left must not be yesterday's.
 */

const SLUG = /^[a-z0-9-]{1,80}$/;
const api = () => (process.env.API_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');

/** null: the server says there is no such thing; undefined: it did not answer. */
async function read<T>(path: string): Promise<T | null | undefined> {
  try {
    // The API limits requests per visitor, not per web server.
    const from = (await headers()).get('x-forwarded-for');
    const res = await fetch(`${api()}/v1/public/locations/${path}`, {
      cache: 'no-store',
      headers: from ? { 'x-forwarded-for': from } : {},
    });
    if (res.ok) return (await res.json()) as T;
    return res.status === 404 ? null : undefined;
  } catch {
    return undefined;
  }
}

const readSalon = cache((slug: string) => read<PublicLocation>(slug));

/** Who the last part of the address names: the id of a specialist. */
const named = (salon: PublicLocation, who: string): Artist | undefined =>
  salon.staff.find((s) => s.id === who.toLowerCase());

async function freeTimes(slug: string, query: Record<string, string>) {
  const answer = await read<{ slots: Slot[] }>(
    `${slug}/availability?${new URLSearchParams(query).toString()}`,
  );
  return answer?.slots;
}

function firstTimes(
  service: NearestTimes['service'],
  slots: Slot[],
  staffId: string,
): NearestTimes | null {
  const own = slots
    .filter((s) => s.staffIds.includes(staffId))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const date = own[0]?.date;
  if (!date) return null;
  return {
    service,
    date,
    times: own
      .filter((s) => s.date === date)
      .slice(0, TIMES_SHOWN)
      .map(({ start, time, discountPercent }) => ({ start, time, discountPercent })),
  };
}

const servicesOf = (salon: PublicLocation, artist: Artist) =>
  salon.services.filter((s) => artist.serviceIds.includes(s.id));

/** The address of a specialist's page for an old link with their id; null when there is none. */
export async function artistPath(slug: string, staffId: string): Promise<string | null> {
  if (!SLUG.test(slug)) return null;
  const salon = await readSalon(slug);
  const artist = salon && named(salon, staffId);
  return salon && artist ? artistPage(salon.slug, artist) : null;
}

/**
 * The page of a specialist. null: no such salon or specialist (404). Throws when the server cannot
 * be reached, so that a page that exists is never answered as missing.
 */
export const artistView = cache(
  async (slug: string, who: string): Promise<ArtistView | GoneView | null> => {
    if (!SLUG.test(slug)) return null;
    const salon = await readSalon(slug);
    if (salon === undefined) throw new Error('The salon could not be read');
    const artist = salon && named(salon, who);
    if (!salon || !artist) return null;
    const services = servicesOf(salon, artist);
    const today = todayIn(salon.timezone);
    const [service] = services;
    const slots =
      service &&
      (await freeTimes(salon.slug, {
        serviceId: service.id,
        staffId: artist.id,
        from: today,
        to: addDays(today, DAYS_AHEAD - 1),
      }));
    return {
      kind: 'artist',
      salon,
      artist,
      services,
      nearest: service && slots && firstTimes(service, slots, artist.id),
      today,
    };
  },
);
