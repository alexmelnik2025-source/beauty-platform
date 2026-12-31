import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { paymentNoticeAmount } from '../src/paymentNotice';
import { referralShare, type Referral } from '../src/referral';
import { shareMessage } from '../src/share';
import { compactVoucherCode, voucherLookupCode, voucherStatus } from '../src/voucherCode';

describe('gift card and referral code alphabets', () => {
  const referral: Referral = {
    code: 'ab23cd45',
    friendPercent: 15,
    rewardGrosze: 500,
    friends: [],
  };
  const url = 'https://example.org/book';
  const ordinary = shareMessage(DICTIONARIES.en.salon.shareText, 'Salon', url);

  it('only removes internal separators for gift cards', () => {
    const pasted = '\u202fAb23 cD45\t';
    expect(voucherLookupCode(pasted)).toBe('AB23CD45');
    expect(referralShare({ ...referral, code: pasted }, 'Salon', url, 'en')).toEqual(ordinary);

    const trimmed = { ...referral, code: '\u202fAb23cD45\t' };
    const invite = referralShare(trimmed, 'Salon', url, 'en');
    expect(invite.message).toContain('AB23CD45');
    expect(referralShare(trimmed, 'Salon', url, 'en')).toEqual(invite);
    expect(trimmed.code).toBe('\u202fAb23cD45\t');
  });

  it.each(['i', 'l', 'o', '1', '0'])('allows %s only in gift cards', (character) => {
    const code = 'ab23cd4' + character;
    expect(compactVoucherCode(code)).toBe('AB23CD4' + character.toUpperCase());
    expect(referralShare({ ...referral, code }, 'Salon', url, 'en')).toEqual(ordinary);
  });

  it.each(['ab23cd4５', 'ab23cd4ſ', 'ab23cd4ı', 'ab23cd4K'])(
    'rejects lookalikes before converting %s to uppercase',
    (code) => {
      expect(compactVoucherCode(code)).toBeNull();
      expect(voucherLookupCode(code)).toBeNull();
      expect(referralShare({ ...referral, code }, 'Salon', url, 'en')).toEqual(ordinary);
    },
  );
});

it.each(LOCALES)('distinguishes an expired card from other results in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const expired = voucherStatus('expired', t);
  expect(expired).toBe(t.voucherCheck.statusExpired);
  expect(expired.trim()).not.toBe('');
  for (const status of ['active', 'used', 'cancelled'] as const) {
    expect(voucherStatus(status, t)).not.toBe(expired);
  }
});

describe('repeated payment notices', () => {
  const amount = { path: 'amountGrosze', message: '000501' };
  const currency = { path: 'currency', message: 'EUR' };

  it('reads duplicate fields once without adding the charge twice', () => {
    expect(paymentNoticeAmount([amount, currency, currency, amount])).toEqual({
      value: 501,
      currency: 'EUR',
    });
  });

  it('does not reuse either field when a later notice omits it', () => {
    expect(paymentNoticeAmount([amount, currency])).toEqual({ value: 501, currency: 'EUR' });
    expect(paymentNoticeAmount([currency])).toBeNull();
    expect(paymentNoticeAmount([amount])).toBeNull();
  });

  it('hides an earlier amount when the repeated field is blank', () => {
    const blank = { ...amount, message: '' };
    expect(paymentNoticeAmount([amount, currency, blank])).toBeNull();
    expect(paymentNoticeAmount([blank, currency, amount])).toEqual({ value: 501, currency: 'EUR' });
  });
});
