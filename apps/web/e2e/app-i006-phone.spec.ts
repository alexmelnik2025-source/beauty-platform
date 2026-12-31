import { expect, test } from '@playwright/test';
import * as business from '../../mobile-business/src/phone';
import * as client from '../../mobile-client/src/phone';
import * as web from '../lib/phone';

const examples = [
  // Salon time zone, pasted number, number sent to the API.
  ['Europe/Warsaw', '600100200', '+48600100200'],
  ['Europe/Warsaw', '+48600100200', '+48600100200'],
  ['Europe/Warsaw', '0048600100200', '+48600100200'],
  ['Europe/Warsaw', '48600100200', '+48600100200'],
  ['Europe/Warsaw', ' (48) 600\u00a0100–200 ', '+48600100200'],
  ['Europe/Warsaw', '00 (48) 600‑100—200', '+48600100200'],
  // A local number can start with the calling code. Never infer it by prefix alone.
  ['Europe/Warsaw', '48 123 45 67', '+48481234567'],
  // Match I005: incomplete or malformed Polish numbers stay invalid for the form.
  ['Europe/Warsaw', '4860010020', '4860010020'],
  ['Europe/Warsaw', '486001002000', '486001002000'],
  ['Europe/Warsaw', '48 060 100 200', '48060100200'],
  ['Europe/Warsaw', '600 100 20', '60010020'],
  ['Europe/Kyiv', '050 123 45 67', '+380501234567'],
  [' Europe/Kyiv ', '380 (50) 123-45-67', '+380501234567'],
  ['Europe/Kiev', '380123456', '+380380123456'],
  ['Europe/Minsk', '375 (29) 123 45 67', '+375291234567'],
  ['Europe/Vilnius', '370 612 34567', '+37061234567'],
  ['Europe/Istanbul', '90 532 100 20 00', '+905321002000'],
  ['Europe/Rome', '06 1234 5678', '+390612345678'],
  ['Europe/Berlin', '49 123 4567', '+49491234567'],
  ['Europe/Kyiv', '+48 (600) 100 200', '+48600100200'],
  ['Europe/Warsaw', '0049 151 2345 6789', '+4915123456789'],
  ['Europe/Warsaw', '+44 (0) 7700 900123', '+447700900123'],
  ['Europe/Warsaw', '00 44 ( 0 ) 7700 900123', '+447700900123'],
  ['Europe/Warsaw', '+0 600 100 200', ''],
  ['Europe/Warsaw', '000 600 100 200', ''],
] as const;

for (const [name, phone] of Object.entries({ client, business, web })) {
  test(`I006: ${name} normalizes the same contact numbers`, () => {
    for (const [zone, input, expected] of examples) {
      const dial = phone.dialForTimeZone(zone);
      expect.soft(phone.normalizePhone(input, dial), `${zone}: ${input}`).toBe(expected);
    }
  });
}
