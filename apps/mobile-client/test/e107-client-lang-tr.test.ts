import { expect, it } from 'vitest';
import { checkContact } from '../src/booking';
import { DICTIONARIES } from '../src/i18n';
import { dialForTimeZone } from '../src/phone';

it.each(['Europe/Warsaw', 'Europe/Istanbul'])(
  'keeps the Turkish phone example reachable when booking in %s',
  (zone) => {
    const phone = DICTIONARIES.tr.book.badPhone.match(/\+?\d[\d ]*\d/)?.[0];
    expect(phone).toBeDefined();
    const result = checkContact(
      {
        name: 'Ayşe Kaya',
        phone: phone!,
        email: 'ayse@example.com',
        acceptTerms: true,
        marketingConsent: false,
      },
      dialForTimeZone(zone),
    );
    expect(result).toMatchObject({ ok: true, contact: { phone: '+905321002000' } });
  },
);
