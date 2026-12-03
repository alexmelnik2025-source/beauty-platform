import { describe, expect, it } from 'vitest';
import { checkContact } from '../src/booking';
import { waitlistPhone } from '../src/waitlist';

describe('phone numbers pasted from a contact', () => {
  it.each([
    ['600\u00a0100\u00a0200', '+48600100200'],
    ['+48\u202f600‑100‑200', '+48600100200'],
    ['00 44 (7700) 900‐123', '+447700900123'],
    ['+39 (06) 1234 5678', '+390612345678'],
  ])('keeps the international number for booking and the waitlist: %s', (phone, expected) => {
    const form = {
      name: 'Anna',
      email: 'anna@example.com',
      phone,
      acceptTerms: true,
      marketingConsent: false,
    };
    expect(checkContact(form)).toMatchObject({ ok: true, contact: { phone: expected } });
    expect(waitlistPhone(phone, 'Europe/Warsaw')).toBe(expected);
  });
});
