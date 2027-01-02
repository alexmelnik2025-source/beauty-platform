import { headers } from 'next/headers';
import { cache } from 'react';
import type { ArtistView } from './artist';
import { publicSalon } from './seo';
import type { SpecialistPage } from './types';

/**
 * Everything the page of a specialist reads from the server (server components only).
 *
 * `who` is the end of their link ("nazar"), an earlier one or their id (old links, printed codes).
 * null: nobody of this salon has or had it (404). Throws when the server does not answer, so that
 * a page that exists is never answered as missing. Read anew for every visit: a free time, a price
 * or a specialist who left must not be yesterday's.
 */
export const artistView = cache(async (slug: string, who: string): Promise<ArtistView | null> => {
  const own = /^[a-z0-9-]{1,80}$/;
  if (!own.test(slug) || !own.test(who)) return null;
  // The API limits requests per visitor, not per web server.
  const from = (await headers()).get('x-forwarded-for');
  const url = process.env.API_URL ?? 'http://127.0.0.1:4000';
  const [res, salon] = await Promise.all([
    fetch(`${url.replace(/\/+$/, '')}/v1/public/locations/${slug}/specialists/${who}`, {
      cache: 'no-store',
      headers: from ? { 'x-forwarded-for': from } : {},
    }),
    // Only for the brand colour.
    publicSalon(slug),
  ]);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The specialist could not be read: ${res.status}`);
  return { page: (await res.json()) as SpecialistPage, brandColor: salon?.brandColor ?? null };
});
