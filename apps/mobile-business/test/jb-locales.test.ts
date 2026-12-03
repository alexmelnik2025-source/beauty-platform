import { expect, it } from 'vitest';
import { DICTIONARIES } from '../src/i18n';

it.each(Object.entries(DICTIONARIES))('%s has localized booking and field guidance', (_, t) => {
  expect(t.waitlist.automaticBooking).not.toBe('Auto');
  expect(t.reviews.replyRequired).not.toBe(t.reviews.reply);
  expect(t.blocks.reasonRequired).not.toBe(t.blocks.reason);
  expect(t.retry.trim()).not.toBe('');
});
