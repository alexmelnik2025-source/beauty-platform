import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { pickupDesk, pickupLabel, pickupWords } from '../src/pickupWords';
import { referralWords } from '../src/referralWords';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';
import { waitlistWords } from '../src/waitlistWords';

const expected = {
  pl: {
    hour: 'godz.',
    reward: 'Nagroda (EUR)',
    slot: 'Termin 14:30 trzymany do 12:00',
    pickup: 'Odbiór',
    code: 'Kod zamówienia',
  },
  en: {
    hour: 'h',
    reward: 'Reward (EUR)',
    slot: 'Slot 14:30 held until 12:00',
    pickup: 'Pickup',
    code: 'Order code',
  },
  uk: {
    hour: 'год.',
    reward: 'Нагорода (EUR)',
    slot: 'Час 14:30 утримується до 12:00',
    pickup: 'Самовивіз',
    code: 'Код замовлення',
  },
  ru: {
    hour: 'ч.',
    reward: 'Награда (EUR)',
    slot: 'Время 14:30 удерживается до 12:00',
    pickup: 'Самовывоз',
    code: 'Код заказа',
  },
};

describe.each(LOCALES)('salon words in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const alerts = alertSettingsWords[locale];
  const words = expected[locale];

  it.each([0, 1, 2, 5, 11, 12, 13, 14, 22])('keeps the hour abbreviation for %i', (count) => {
    expect(alerts.hours.replace('{n}', String(count))).toBe(`${count} ${words.hour}`);
  });

  it('preserves amount, currency and both waitlist times', () => {
    expect(alerts.tillDifferenceValue.replace('{amount}', '50').replace('{currency}', 'zł')).toBe(
      '50 zł',
    );
    expect(referralWords[locale].otherReward.replace('{currency}', 'EUR')).toBe(words.reward);
    expect(waitlistWords(t).offered.replace('{time}', '14:30').replace('{until}', '12:00')).toBe(
      words.slot,
    );
  });

  it('uses the same language for pickup and the order desk', () => {
    expect(pickupLabel(t)).toBe(words.pickup);
    expect(pickupDesk[locale].code).toBe(words.code);
  });

  it('provides every salon label with nonblank text', () => {
    for (const group of [alertSettingsWords, referralWords, pickupWords, pickupDesk]) {
      expect(Object.keys(group[locale]).sort()).toEqual(Object.keys(group.pl).sort());
      for (const label of Object.values(group[locale])) expect(label).toMatch(/\S/);
    }
    expect(waitlistWords(t)).toMatchObject({
      allDay: expect.stringMatching(/\S/),
      booked: expect.stringMatching(/\S/),
    });
  });
});

it('uses Polish for an unknown dictionary and waitlist section', () => {
  const unknown = { ...DICTIONARIES.en, waitlist: { ...DICTIONARIES.en.waitlist } };
  expect(waitlistWords(unknown)).toEqual(waitlistWords(DICTIONARIES.pl));
  expect(pickupLabel(unknown)).toBe(expected.pl.pickup);
});
