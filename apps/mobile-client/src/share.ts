import { fill } from './i18n';

/**
 * "Poleć salon" (task 151): the client sends a friend the salon's booking link. On a phone the
 * system share sheet opens; in the web preview the browser's share menu, or the link is copied.
 * No React Native here — the platform's share is passed in, so it is tested in Vitest
 * (test/share.test.ts).
 */

export interface ShareMessage {
  /** "GESTALT BARBERSHOP — umów się online: https://…" */
  message: string;
  /** Empty when there is no page to open: a gift voucher's code. */
  url: string;
  title: string;
}

/** The text that goes with the link; {name} and {url} are filled in. */
export function shareMessage(template: string, name: string, url: string): ShareMessage {
  return {
    message: fill(template, { name, url }),
    url,
    title: name,
  };
}

export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

// Browser share sheets may reject with a DOMException from a different realm.
export function isShareCancellation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

export interface ShareTools {
  /** The phone's share sheet (React Native Share). */
  native?: (content: ShareMessage) => Promise<{ action: string }>;
  /** The browser's share menu (navigator.share), when it has one. */
  webShare?: (data: { title: string; text: string; url?: string }) => Promise<void>;
  /** Copy to the device or browser clipboard. */
  copy?: (text: string) => Promise<void>;
}

// Each tap builds fresh tools and content. Join only identical, still pending requests.
const pending = new Map<string, Promise<ShareResult>>();

/**
 * Shares with what the platform has: share sheet → browser menu → copying the link (or, with
 * `copy: 'message'`, the whole text — task 411).
 */
export function shareSalon(
  content: ShareMessage,
  tools: ShareTools,
  copy: 'url' | 'message' = 'url',
): Promise<ShareResult> {
  const key = JSON.stringify([content.title, content.message, content.url, copy]);
  const active = pending.get(key);
  if (active) return active;
  const request = send(content, tools, copy).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

// A second tap with different content must not
// fall through to the clipboard when a menu is already open.
let nativeSheetOpen = false;
let webSheetOpen = false;

async function send(
  content: ShareMessage,
  tools: ShareTools,
  copy: 'url' | 'message',
): Promise<ShareResult> {
  // An empty URL is intentional for text-only gifts. Reject malformed links
  // before the browser can resolve them relative to the current page.
  if (content.url) {
    if (!/^https?:\/\/[^/\\\s]/i.test(content.url)) return 'failed';
    try {
      new URL(content.url);
    } catch {
      return 'failed';
    }
  }
  if (tools.native) {
    if (nativeSheetOpen) return 'cancelled';
    nativeSheetOpen = true;
    try {
      const result = await tools.native(content);
      if (result?.action === 'dismissedAction') return 'cancelled';
      return result?.action === 'sharedAction' ? 'shared' : 'failed';
    } catch (error) {
      if (isShareCancellation(error)) return 'cancelled';
      // The device could not open the share sheet. Try the remaining tools.
    } finally {
      nativeSheetOpen = false;
    }
  }
  if (tools.webShare) {
    if (webSheetOpen) return 'cancelled';
    webSheetOpen = true;
    try {
      await tools.webShare({
        title: content.title,
        text: content.message,
        ...(content.url && { url: content.url }),
      });
      return 'shared';
    } catch (error) {
      // The person closed the menu: nothing to say. Any other problem: copy the link instead.
      if (isShareCancellation(error)) return 'cancelled';
    } finally {
      webSheetOpen = false;
    }
  }
  if (tools.copy) {
    const text = copy === 'message' ? content.message : content.url;
    if (!text.trim()) return 'failed';
    try {
      await tools.copy(text);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}

/** Task 411: what the client's visit share says ({service}, {staff}, {day}, {time}, {salon}…). */
export function visitShareMessage(
  template: string,
  visit: {
    service: string;
    staff: string;
    day: string;
    time: string;
    salon: string;
    address: string;
  },
  url: string,
): ShareMessage {
  return { message: fill(template, { ...visit, url }), url, title: visit.salon };
}
