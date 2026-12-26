import { expect, it } from 'vitest';
import { DICTIONARIES } from '../src/i18n';

// A failed switch to another slot can release the first hold immediately.
// BookingScreen uses the same message for that lost hold and for a timeout.
it.each([
  ['pl', /wybierz.*termin/i],
  ['en', /choose.*time/i],
] as const)(
  'does not claim ten minutes elapsed when a hold is released early (%s)',
  (locale, retry) => {
    const message = DICTIONARIES[locale].book.HOLD_EXPIRED;
    expect(message).not.toMatch(/\b(10|ten|dziesięć)\s+min/i);
    expect(message).toMatch(retry);
  },
);
