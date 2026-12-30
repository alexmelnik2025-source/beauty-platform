import { expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { referralShare, type Referral } from '../src/referral';
import { shareMessage } from '../src/share';

const url = 'https://example.org/book';
const referral: Referral = { code: 'ANNA7K2M', friendPercent: 15, rewardGrosze: 2000, friends: [] };

it.each(LOCALES)('shares the canonical code without changing the salon or link (%s)', (locale) => {
  const pasted = { ...referral, code: '\u00a0 aNna7k2m\t' };
  const expected = referralShare(referral, 'My Salon', url, locale);
  expect(expected.message).toContain('ANNA7K2M');
  expect(referralShare(pasted, 'My Salon', url, locale)).toEqual(expected);
});

it.each([
  '',
  '  ',
  undefined,
  null,
  12345678,
  'ANNA7K2',
  'ANNA7K2MM',
  'ANN 7K2M',
  'ANNA7K2!',
  'ANNA0K2M',
])('shares only the salon booking invitation for unusable code %s', (code) => {
  const incomplete = { ...referral, code } as Referral;
  for (const locale of LOCALES) {
    expect(referralShare(incomplete, 'Salon', url, locale)).toEqual(
      shareMessage(DICTIONARIES[locale].salon.shareText, 'Salon', url),
    );
  }
});

it('avoids a dangling booking prompt when both code and link are missing', () => {
  expect(referralShare({} as Referral, 'Salon', '', 'en')).toEqual({
    message: 'Salon',
    title: 'Salon',
    url: '',
  });
});
