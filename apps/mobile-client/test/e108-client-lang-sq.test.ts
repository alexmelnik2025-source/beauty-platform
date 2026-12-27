import { expect, it } from 'vitest';
import { sq } from '../src/locales/sq';
import { dialForTimeZone, normalizePhone } from '../src/phone';

it('keeps the Albanian phone example in Albania for shipping and salon bookings', () => {
  const example = sq.book.badPhone.match(/\+?\d[\d ]+\d/)?.[0];
  expect(example).toBeDefined();
  const local = normalizePhone(example!, dialForTimeZone('Europe/Tirane'));
  expect(local).toMatch(/^\+3556\d{8}$/);
  expect(normalizePhone(example!)).toBe(local);
  expect(normalizePhone(example!, dialForTimeZone('Europe/Rome'))).toBe(local);
});
