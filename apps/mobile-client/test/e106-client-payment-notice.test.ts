import { expect, it } from 'vitest';
import { DICTIONARIES } from '../src/i18n';

// The salon can charge for multiple no-shows. The total is optional on the booking screen.
it.each([
  ['uk', 'цей візит', 'пропущені візити', 'у салоні'],
  ['ru', 'этот визит', 'пропущенные визиты', 'в салоне'],
] as const)(
  'explains both charges even without a total in %s',
  (locale, current, missed, place) => {
    const notice = DICTIONARIES[locale].book.payNotice.toLowerCase();
    expect(notice).toContain(missed);
    expect(notice).toContain(current);
    expect(notice).toContain(place);
  },
);
