import type { ShareResult } from '../share';
import type { Dictionary } from '../i18n';

export function bookingLinkLabels(t: Dictionary) {
  return t.bookingLink.labels;
}

export function shareFeedback(t: Dictionary, result: ShareResult, copied: string, failed: string) {
  if (result === 'copied') return copied;
  if (result === 'failed') {
    // The embed card passes the same link-specific fallback as the booking URL.
    if (copied === t.bookingLink.codeCopied && failed === t.bookingLink.failed) {
      return `${t.bookingLink.embedCopy} — ${t.error.generic}`;
    }
    return failed;
  }
  return bookingLinkLabels(t)[result];
}
