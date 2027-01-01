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
  lt: {
    hour: 'val.',
    reward: 'Dovana (EUR)',
    slot: 'Laikas 14:30 laikomas iki 12:00',
    pickup: 'Atsiėmimas',
    code: 'Užsakymo kodas',
  },
  de: {
    hour: 'Std.',
    reward: 'Prämie (EUR)',
    slot: 'Termin 14:30 reserviert bis 12:00',
    pickup: 'Abholung',
    code: 'Bestellcode',
  },
  fr: {
    hour: 'h',
    reward: 'Récompense (EUR)',
    slot: 'Créneau 14:30 réservé jusqu’à 12:00',
    pickup: 'Retrait',
    code: 'Code de commande',
  },
  es: {
    hour: 'h',
    reward: 'Recompensa (EUR)',
    slot: 'Hora 14:30 reservada hasta 12:00',
    pickup: 'Recogida',
    code: 'Código del pedido',
  },
  it: {
    hour: 'h',
    reward: 'Premio (EUR)',
    slot: 'Orario 14:30 riservato fino a 12:00',
    pickup: 'Ritiro',
    code: 'Codice ordine',
  },
  pt: {
    hour: 'h',
    reward: 'Recompensa (EUR)',
    slot: 'Horário 14:30 reservado até 12:00',
    pickup: 'Levantamento',
    code: 'Código da encomenda',
  },
};

describe.each(Object.keys(expected) as (keyof typeof expected)[])('salon words in %s', (locale) => {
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
