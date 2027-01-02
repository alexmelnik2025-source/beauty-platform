import { friendCode } from './friend-code';
import type { SpecialistPage } from './types';

/**
 * The public page of one specialist (owner 02.01.2027): /{locale}/b/{salon}/{specialist}, where a
 * specialist's own link and QR code lead. It is read from the server only in ./artist-data.ts.
 */
export interface ArtistView {
  page: SpecialistPage;
  brandColor: string | null;
}

export type FreeTime = SpecialistPage['times'][number];

/** The address of a specialist's page after the language. */
export function artistPage(slug: string, who: { handle: string; staffId: string }): string {
  return `b/${slug}/${lastPart(who.handle, who.staffId)}`;
}

/** The link a specialist gives out: short, in the visitor's language (app/s/[slug]/[who]). */
export function artistShortLink(slug: string, who: { handle: string; id: string }): string {
  return `/s/${slug}/${lastPart(who.handle, who.id)}`;
}

/** These two words are the salon's own pages there: such a specialist is opened by their id. */
const lastPart = (handle: string, id: string) =>
  handle && handle !== 'privacy' && handle !== 'regulamin' ? handle : id;

/** "1 godz. 20 min", "1 hr 20 min": the length of a visit in the reader's own short units. */
export function lengthText(minutes: number, localeTag: string): string {
  const part = (value: number, unit: 'hour' | 'minute') =>
    new Intl.NumberFormat(localeTag, { style: 'unit', unit, unitDisplay: 'short' }).format(value);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return part(rest, 'minute');
  return rest ? `${part(hours, 'hour')} ${part(rest, 'minute')}` : part(hours, 'hour');
}

const shortText = (value: string) => value.trim().replace(/\s+/g, ' ').slice(0, 300);

/** The query of a server page. */
export type PageQuery = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** The visitor's own query that goes on with them: where they came from (utm_…), a friend's code. */
export function carriedQuery(query: PageQuery): URLSearchParams {
  const kept = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (key.startsWith('utm_') && first(value)) kept.set(key, first(value)!);
  const friend = friendCode(first(query.ref));
  if (friend) kept.set('ref', friend);
  return kept;
}

/**
 * The usual booking of the salon with what is already chosen. Without a service it starts at the
 * services of this specialist (`step=service` says: do not lead back to their page).
 */
export function bookingHref(
  locale: string,
  slug: string,
  chosen: { staffId: string; serviceId?: string; start?: string; codeOf?: string },
  carried: string,
): string {
  const query = new URLSearchParams(carried);
  query.set('staff', chosen.staffId);
  if (chosen.serviceId) query.set('service', chosen.serviceId);
  else query.set('step', 'service');
  if (chosen.serviceId && chosen.start) query.set('start', chosen.start);
  // Somebody else's link was opened (a specialist who left): the visit still counts as theirs.
  if (chosen.codeOf) query.set('code', chosen.codeOf);
  return `/${locale}/b/${slug}?${query.toString()}`;
}

/**
 * Whether a link of the booking page is a specialist's own link (/s/{salon}?staff=…, also from a
 * printed QR code): their page opens first. Links that already chose something go on as before:
 * a service ("book again"), products, a voucher, the window on the salon's own site.
 */
export function opensArtistPage(query: PageQuery): string | null {
  const staff = first(query.staff);
  if (!staff || !/^[0-9a-f-]{36}$/i.test(staff)) return null;
  const chosen = ['service', 'step', 'embed', 'product', 'bon'].some((key) => query[key]);
  return chosen ? null : staff.toLowerCase();
}

/** Title, description and picture of the page for search engines and link previews. */
export function artistSummary({ name, salon, profile }: SpecialistPage, specialty: string) {
  return {
    title: [name, specialty, salon.name].filter(Boolean).join(' · '),
    description: profile?.bio?.trim() ? shortText(profile.bio) : null,
    image: profile?.photoUrl ?? profile?.works[0]?.url ?? salon.photoUrl,
  };
}
