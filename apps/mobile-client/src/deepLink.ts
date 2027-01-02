import { SALON_PAGES } from './api';
import type { BookingPreset } from './booking';
import { WEB_URL } from './config';
import { LOCALES } from './i18n';
import { friendCode } from './referral';

/**
 * Task Q2 (part 5): a link that opens the app at a salon — from the "Install the app" row on the
 * salon's booking page, the Android intent link, a QR code or a shared link.
 *
 *   beauty-client://b/{salon}?service=…&staff=…   the app's own scheme (app.json)
 *   https://…/{language}/b/{salon}?service=…      the salon's booking page (universal / app link)
 *   https://…/s/{salon}                           the salon's short link
 *   exp://…/--/b/{salon}                          the same paths in Expo Go while developing
 *
 * With a service the booking starts straight at the free times (the same `?service=&staff=` as
 * the web page, "Book again" and "Finish your booking"), and with a time of the salon's message
 * ("Pora wrócić": `&start=…`) that time is held at once. A specialist's own link opens their page:
 * `/b/{salon}/{specialist}`, `/s/{salon}/{specialist}`, and the older one, also printed as a QR
 * code, with only `?staff=…`. With `step=service` the website already left that page: the booking
 * starts at the services, and that specialist's times follow. Without either the salon's page opens.
 * A friend's code (`?ref=…`, "Refer a friend") goes along to the promo code field of the summary.
 * No React Native here — tested in Vitest (test/deepLink.test.ts).
 */

export interface DeepLink {
  slug: string;
  preset?: BookingPreset;
  /** A specialist's page: the end of their link or their id. */
  specialist?: string;
  /** The friend's code of a link that opens a page: for the booking begun there. */
  promoCode?: string;
}

const SLUG = /^[a-zA-Z0-9-]{1,80}$/;
/** As the server makes them: small letters without accents, digits and hyphens. */
const HANDLE = /^[a-z0-9-]{1,80}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function split(url: string): { path: string[]; query: URLSearchParams } | null {
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^?#]*)(\?[^#]*)?/i.exec(url.trim());
  if (!match) return null;
  const scheme = match[1]?.toLowerCase();
  const path = (match[2] ?? '').replace(/\/+$/, '').split('/');
  if (scheme === 'http' || scheme === 'https') {
    const host = path.shift();
    // URL normalizes backslashes and strips tabs/newlines before checking the origin.
    if (!host || /[\\@\t\r\n]/.test(host)) return null;
    try {
      const link = new URL(url.trim());
      if (link.username || link.password) return null;
      const previewOrigin = typeof window === 'undefined' ? undefined : window.location?.origin;
      if (link.origin !== new URL(WEB_URL).origin && link.origin !== previewOrigin) return null;
    } catch {
      return null;
    }
  } else if (scheme === 'exp' || scheme === 'exps') {
    const host = path.shift();
    if (!host || /[\\@\s]/.test(host)) return null;
    try {
      // Expo connects over HTTP(S). Custom schemes accept malformed host escapes.
      new URL(`https://${host}`);
    } catch {
      return null;
    }
    const marker = path.indexOf('--');
    if (marker < 0) return null;
    path.splice(0, marker + 1);
  } else if (scheme === 'beauty-client') {
    // Both beauty-client://b/salon and beauty-client:///b/salon name the app route.
    if (path[0] === '') path.shift();
  } else {
    return null;
  }
  try {
    return { path: path.map(decodeURIComponent), query: new URLSearchParams(match[3] ?? '') };
  } catch {
    return null;
  }
}

/** The salon (and service / specialist) a link points to, or null when it is not such a link. */
export function parseDeepLink(url: string | null | undefined): DeepLink | null {
  if (!url) return null;
  const parts = split(url);
  if (!parts) return null;
  const { path, query } = parts;
  let slug: string | undefined;
  let who: string | undefined;
  if (path[0] === 'b' || path[0] === 's') [, slug, who] = path.length <= 3 ? path : [];
  else if (path[1] === 'b' && LOCALES.some((locale) => locale === path[0]))
    [, , slug, who] = path.length <= 4 ? path : [];
  if (!slug || !SLUG.test(slug)) return null;
  slug = slug.toLowerCase();
  // Ambiguous presets must not silently book the first of two different services.
  const singleId = (key: string) => {
    const values = query.getAll(key);
    return values.length === 1 ? (values[0] ?? '').toLowerCase() : '';
  };
  const friend = friendCode(singleId('ref'));
  const code = friend ? { promoCode: friend } : {};
  if (who !== undefined) {
    who = who.toLowerCase();
    return HANDLE.test(who) && !SALON_PAGES.includes(who)
      ? { slug, specialist: who, ...code }
      : null;
  }
  const service = singleId('service');
  const staff = singleId('staff');
  if (!ID.test(service)) {
    if (!ID.test(staff)) return { slug, ...code };
    // Something was chosen already, as on the website (apps/web/lib/artist.ts).
    const chosen = ['service', 'step', 'product', 'bon'].some((key) => query.get(key));
    return chosen
      ? { slug, preset: { staffId: staff, ...code } }
      : { slug, specialist: staff, ...code };
  }
  if (!ID.test(staff)) return { slug, preset: { serviceId: service, ...code } };
  const start = singleId('start').toUpperCase();
  const time = INSTANT.test(start) && !Number.isNaN(Date.parse(start));
  return {
    slug,
    preset: {
      serviceId: service,
      staffId: staff,
      ...(time ? { start, holdForGuest: true } : {}),
      ...code,
    },
  };
}

/** A product link identifies only the card. The buyer's Market determines the country. */
export function marketCardLink(url: string | null | undefined) {
  const path = url && split(url)?.path;
  if (!path || path.length !== 3 || path[0] !== 'market' || path[1] !== 'products') return;
  const id = path[2];
  return id && ID.test(id) ? id.toLowerCase() : undefined;
}
