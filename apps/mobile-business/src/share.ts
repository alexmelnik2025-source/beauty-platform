import type { Location } from './api';
import { fitsQr } from './qr';

/**
 * "Link do rezerwacji" in the business app (task 152): the owner or a manager sends the salon's
 * booking link (Instagram bio, WhatsApp, a text message). On a phone the system share sheet
 * opens (it has "Copy" too); in the web preview the browser's share menu, or the link is
 * copied. No React Native here — the platform's share is passed in, so it is tested in Vitest
 * (test/share.test.ts). The same rules as apps/mobile-client/src/share.ts.
 */

/** The salon's booking page in its own language, e.g. https://…/pl/b/gestalt-barbershop. */
export function bookingLink(
  webUrl: string,
  location: Pick<Location, 'slug' | 'defaultLocale'>,
): string {
  return `${webUrl.replace(/\/+$/, '')}/${location.defaultLocale}/b/${encodeURIComponent(location.slug)}`;
}

/**
 * What the QR code opens (task 354): the salon's short link marked as coming from the QR code —
 * the same link as the cabinet's "Kod QR", e.g. https://…/s/gestalt-barbershop?utm_source=qr.
 */
export function qrLink(webUrl: string, location: Pick<Location, 'slug'>): string {
  return `${shortLink(webUrl, location)}?utm_source=qr`;
}

/**
 * Task Q2: the QR code of one specialist — the salon's QR link with their id, so the booking
 * page offers them first and "Skąd przyszli" counts the visits from this very code.
 */
export function staffQrLink(
  webUrl: string,
  location: Pick<Location, 'slug'>,
  staffId: string,
): string {
  return `${qrLink(webUrl, location)}&staff=${encodeURIComponent(staffId)}`;
}

/**
 * "Mój link" (owner 02.01.2027): a specialist's own short link, e.g. https://…/s/gestalt/nazar.
 * It opens their page; the website counts visits from it as from their QR code.
 */
export function staffPageLink(
  webUrl: string,
  location: Pick<Location, 'slug'>,
  staff: { id: string; handle?: string | null },
): string {
  const { id, handle } = staff;
  // These two words are the salon's own pages at that address: such a specialist goes by id.
  const own = handle && /^[a-z0-9-]+$/.test(handle) && !/^(privacy|regulamin)$/.test(handle);
  return `${shortLink(webUrl, location)}/${own ? handle : encodeURIComponent(id)}`;
}

/**
 * Task 355: the salon's short link for an Instagram bio or a business card — opens booking in
 * the language of the client's phone (as "Krótki link" in the cabinet), e.g. https://…/s/gestalt.
 */
export function shortLink(webUrl: string, location: Pick<Location, 'slug'>): string {
  return `${webUrl.replace(/\/+$/, '')}/s/${encodeURIComponent(location.slug)}`;
}

/**
 * Task 355: the booking button for the salon's own website (public/embed.js of the web app) —
 * the same code as "Przycisk rezerwacji na Twoją stronę" in the cabinet, in the salon's language.
 */
export function embedCode(
  webUrl: string,
  location: Pick<Location, 'slug' | 'defaultLocale'>,
): string {
  const base = webUrl.replace(/\/+$/, '');
  return `<script src="${base}/embed.js" data-salon="${location.slug}" data-lang="${location.defaultLocale}" async></script>`;
}

// Lone surrogates from JSON make encodeURIComponent throw during render.
function usableId(value: string | null | undefined): value is string {
  return typeof value === 'string' && !!value.trim() && !/[\uD800-\uDFFF]/u.test(value);
}

function validWebLink(url: string): boolean {
  // URL alone repairs missing slashes, backslashes and embedded line breaks.
  if (!/^https?:\/\/[^/]/i.test(url) || /[\\\s\p{Cc}\p{Cs}]/u.test(url)) return false;
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

/** A location without a public slug has no booking page or QR destination yet. */
export function bookingLinks(
  webUrl: string,
  location: Pick<Location, 'defaultLocale'> & { slug?: string | null },
) {
  if (!usableId(location.slug) || !validWebLink(webUrl) || /[?#]/.test(webUrl)) return null;
  const slug = location.slug.trim();
  if (slug === '.' || slug === '..') return null;
  const salon = { defaultLocale: location.defaultLocale, slug };
  const qr = qrLink(webUrl, salon);
  if (!fitsQr(qr)) return null;
  return {
    booking: bookingLink(webUrl, salon),
    short: shortLink(webUrl, salon),
    qr,
    staffQr: (staffId: string) => {
      // Both specialist views hide the QR and sharing actions for an empty link.
      if (!usableId(staffId)) return '';
      const link = staffQrLink(webUrl, salon, staffId);
      return fitsQr(link) ? link : '';
    },
    staffPage: (staff: { id: string; handle?: string | null }) => {
      if (!usableId(staff.id)) return '';
      const link = staffPageLink(webUrl, salon, staff);
      return fitsQr(link) ? link : '';
    },
    embed: embedCode(webUrl, salon),
  };
}

export interface ShareMessage {
  message: string;
  url: string;
  title: string;
}

export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

export interface ShareTools {
  /** The phone's share sheet (React Native Share). */
  native?: (content: ShareMessage) => Promise<{ action: string }>;
  /** The browser's share menu (navigator.share), when it has one. */
  webShare?: (data: { title: string; text: string; url: string }) => Promise<void>;
  /** Copy to the clipboard (navigator.clipboard.writeText). */
  copy?: (text: string) => Promise<void>;
}

function shareCancelled(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

/** Shares with what the platform has: share sheet → browser menu → copying the link. */
export async function shareLink(content: ShareMessage, tools: ShareTools): Promise<ShareResult> {
  if (!validWebLink(content.url)) return 'failed';
  if (tools.native) {
    try {
      const result = await tools.native(content);
      return result.action === 'dismissedAction' ? 'cancelled' : 'shared';
    } catch {
      return 'failed';
    }
  }
  if (tools.webShare) {
    try {
      await tools.webShare({ title: content.title, text: content.message, url: content.url });
      return 'shared';
    } catch (error) {
      if (shareCancelled(error)) return 'cancelled';
    }
  }
  if (tools.copy) {
    try {
      await tools.copy(content.url);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}

export type CsvShareResult = 'downloaded' | 'shared' | 'cancelled' | 'failed';

export interface CsvShareTools {
  /** In the browser (web preview): save the file (a Blob link). */
  download?: (fileName: string, csv: string) => void;
  /** On a phone: the share sheet with the file's text (mail, a messenger, notes). */
  native?: (content: { title: string; message: string }) => Promise<{ action: string }>;
}

/**
 * Task 220: "Pobierz CSV" in the business app. The browser saves the file; a phone shares its
 * text through the share sheet (saving a real file there would need extra Expo modules).
 */
export async function shareCsv(
  file: { fileName: string; csv: string },
  tools: CsvShareTools,
): Promise<CsvShareResult> {
  if (tools.download) {
    try {
      tools.download(file.fileName, file.csv);
      return 'downloaded';
    } catch {
      return 'failed';
    }
  }
  if (tools.native) {
    try {
      // The byte order mark is for spreadsheet programs opening a file, not for a message.
      const result = await tools.native({
        title: file.fileName,
        message: file.csv.replace(/^\uFEFF/, ''),
      });
      return result.action === 'dismissedAction' ? 'cancelled' : 'shared';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}

export interface TextShareTools {
  /** The phone's share sheet (React Native Share). */
  native?: (content: { title: string; message: string }) => Promise<{ action: string }>;
  /** The browser's share menu (navigator.share), when it has one. */
  webShare?: (data: { title: string; text: string }) => Promise<void>;
  /** Copy to the clipboard (navigator.clipboard.writeText). */
  copy?: (text: string) => Promise<void>;
}

/**
 * Task 351: shares a text (the day plan) — share sheet → browser menu → copying the text. The
 * same order as shareLink, but the whole text is copied, not a link.
 */
export async function shareText(
  content: { title: string; message: string },
  tools: TextShareTools,
): Promise<ShareResult> {
  if (tools.native) {
    try {
      const result = await tools.native(content);
      return result.action === 'dismissedAction' ? 'cancelled' : 'shared';
    } catch {
      return 'failed';
    }
  }
  if (tools.webShare) {
    try {
      await tools.webShare({ title: content.title, text: content.message });
      return 'shared';
    } catch (error) {
      if (shareCancelled(error)) return 'cancelled';
    }
  }
  if (tools.copy) {
    try {
      await tools.copy(content.message);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}
