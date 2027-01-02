import { describe, expect, it, vi } from 'vitest';
import { ApiError, bookingUrl, type Locale } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import {
  referralDay,
  referralFriend,
  referralShare,
  referralTerms,
  type Referral,
} from '../src/referral';
import { referralWords } from '../src/referralWords';
import { promoProblem, promoWords } from '../src/screens/booking/promoWords';
import { shareSalon } from '../src/share';

const nb = '\u00a0';
const referral: Referral = {
  code: 'ANNA7K2M',
  friendPercent: 15,
  rewardGrosze: 2000,
  friends: [
    { firstName: 'Marta', date: '2026-12-12', status: 'rewarded', rewardGrosze: 2000 },
    { firstName: 'Igor', date: '2026-12-29', status: 'waiting', rewardGrosze: 2000 },
  ],
};
const url = bookingUrl('https://app.example.com', 'pl', 'gestalt-barbershop');

describe('"Refer a friend" card in My bonuses', () => {
  it('explains the two numbers, with zloty as "zł" in every language', () => {
    expect(referralTerms(referral, 'PLN', 'pl')).toBe(
      `Znajomy dostanie −15% na pierwszą wizytę.\nTy — 20${nb}zł w bonusach po tej wizycie.`,
    );
    expect(referralTerms(referral, 'PLN', 'ru')).toBe(
      `Друг получит −15${nb}% на первый визит.\nВы — 20${nb}zł бонусами после этого визита.`,
    );
    for (const locale of LOCALES) {
      const text = referralTerms({ ...referral, rewardGrosze: 2550 }, 'PLN', locale);
      expect(text).toContain(`25,50${nb}zł`);
      expect(text).not.toMatch(/PLN|\{|\}/);
      expect(text).toContain('15');
    }
  });

  it('names the number in both currencies when the branches differ, and a friend in their own', () => {
    const both = { ...referral, currencies: ['PLN', 'EUR'] };
    expect(referralTerms(both, 'PLN', 'pl')).toMatch(/Ty — 20\szł \/ 20(,00)?\s€ w bonusach/);
    const came = { ...referral.friends[0]!, currency: 'EUR' };
    expect(JSON.stringify(referralFriend(came, 'PLN', 'pl'))).toMatch(/20(,00)?\s€/);
  });

  it('builds the share text with the salon, the code, the discount and the booking link', () => {
    const content = referralShare(referral, 'GESTALT Barbershop', url, 'pl');
    expect(content).toEqual({
      title: 'GESTALT Barbershop',
      url: 'https://app.example.com/pl/b/gestalt-barbershop',
      message:
        'GESTALT Barbershop: z moim kodem ANNA7K2M dostaniesz −15% na pierwszą wizytę. Umów się online: https://app.example.com/pl/b/gestalt-barbershop',
    });
    for (const locale of LOCALES) {
      const { message } = referralShare(referral, 'Salon $& {code}', url, locale);
      // Names stay literal; every placeholder is filled.
      expect(message).toContain('Salon $& {code}');
      expect(message).toContain('ANNA7K2M');
      expect(message).toContain(url);
      expect(message.replace('Salon $& {code}', '')).not.toMatch(/\{|\}/);
    }
  });

  it('shares through the phone sheet, and copies the whole text where there is none', async () => {
    const content = referralShare(referral, 'GESTALT Barbershop', url, 'pl');
    const native = vi.fn().mockResolvedValue({ action: 'sharedAction' });
    await expect(shareSalon(content, { native }, 'message')).resolves.toBe('shared');
    expect(native).toHaveBeenCalledExactlyOnceWith(content);
    const copy = vi.fn().mockResolvedValue(undefined);
    await expect(shareSalon(content, { copy }, 'message')).resolves.toBe('copied');
    expect(copy).toHaveBeenCalledExactlyOnceWith(content.message);
  });

  it('lists a friend by first name, the day and the reward or "waiting"', () => {
    expect(referralFriend(referral.friends[0]!, 'PLN', 'pl')).toEqual({
      name: 'Marta',
      detail: 'wizyta 12 grudnia',
      rewarded: true,
      badge: `+20${nb}zł`,
    });
    expect(referralFriend(referral.friends[1]!, 'PLN', 'ru')).toEqual({
      name: 'Igor',
      detail: 'запись на 29 декабря',
      rewarded: false,
      badge: 'ждём визита',
    });
    // A friend whose data was erased has no name.
    const erased = { ...referral.friends[0]!, firstName: null };
    expect(referralFriend(erased, 'PLN', 'pl').name).toBe('Znajomy');
    expect(referralFriend({ ...erased, firstName: '  ' }, 'PLN', 'uk').name).toBe('Друг');
  });

  it('formats the day in the salon’s calendar, whatever the phone’s time zone', () => {
    expect(referralDay('2026-12-01', 'pl')).toBe('1 grudnia');
    expect(referralDay('2026-12-31', 'en')).toBe('31 December');
    expect(referralDay('2026-03-08', 'uk')).toBe('8 березня');
    expect(referralDay('not-a-date', 'pl')).toBe('not-a-date');
  });

  it('has every text in all six languages, none left in another language', () => {
    const keys = Object.keys(referralWords.pl).sort();
    for (const locale of LOCALES) {
      const words: Record<string, string> = referralWords[locale];
      expect(Object.keys(words).sort()).toEqual(keys);
      for (const key of keys) {
        expect(words[key]!.trim()).not.toBe('');
        if (locale !== 'pl') expect(words[key]).not.toBe(referralWords.pl[key as 'title']);
      }
    }
  });
});

describe('the friend’s code in the promo code field', () => {
  it.each(LOCALES)('says why one’s own code is refused (%s)', (locale: Locale) => {
    const t = DICTIONARIES[locale];
    const own = new ApiError(409, 'This is your own code', 'PROMO_OWN_CODE');
    expect(promoProblem(own, t, locale)).toBe(promoWords[locale].ownCode);
    const first = new ApiError(409, 'First visit only', 'PROMO_FIRST_VISIT_ONLY');
    expect(promoProblem(first, t, locale)).toBe(promoWords[locale].firstVisitOnly);
    for (const key of [
      'ownCode',
      'friendNote',
      'friendDiscount',
      'servicePrice',
      'servicePay',
    ] as const) {
      expect(promoWords[locale][key].trim()).not.toBe('');
      if (locale !== 'pl') expect(promoWords[locale][key]).not.toBe(promoWords.pl[key]);
    }
  });
});
