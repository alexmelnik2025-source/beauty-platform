import type { ShareResult } from '../share';
import type { Dictionary } from '../i18n';

export function bookingLinkLabels(t: Dictionary) {
  return t.bookingLink.labels;
}

export function shareFeedback(t: Dictionary, result: ShareResult, copied: string, failed: string) {
  if (result === 'copied') return copied;
  if (result === 'failed') return failed;
  return bookingLinkLabels(t)[result];
}
