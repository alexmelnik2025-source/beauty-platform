import { expect, it, jest } from '@jest/globals';
import type { ClientAppointment } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { couponLabels } from '../src/screens/VisitPayment';
import { visitDue } from '../src/visitDue';
import { wishesChanged, wishesSummary } from '../src/wishes';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

const none = { mood: null, drink: null, note: null };

it('adds products to the sum to pay and takes discounts and bonuses off, never below zero', () => {
  const service = { priceGrosze: 20000 } as ClientAppointment['service'];
  expect(visitDue({ service, discountGrosze: 0 })).toBe(20000);
  expect(visitDue({ service, discountGrosze: 2000, reservedBonusGrosze: 3000 })).toBe(15000);
  expect(visitDue({ service, discountGrosze: 2000 }, 4500)).toBe(22500);
  expect(visitDue({ service, discountGrosze: 20000, paidBonusGrosze: 500 })).toBe(0);
});

it('names coupons by their percentage, and by the salon’s name when that would be unclear', () => {
  expect(couponLabels([{ name: 'Скидка 10%' }], 'Купон', 'ru')).toEqual(['Купон 10\u00a0%']);
  expect(couponLabels([{ name: 'Urodziny', percent: 25 }], 'Kupon', 'pl')).toEqual(['Kupon 25%']);
  expect(couponLabels([{ name: 'Darmowa broda' }], 'Kupon', 'pl')).toEqual([
    'Kupon: Darmowa broda',
  ]);
  expect(couponLabels([{ name: 'Urodziny 10%' }, { name: 'Wiosna 10%' }], 'Kupon', 'pl')).toEqual([
    'Kupon: Urodziny 10%',
    'Kupon: Wiosna 10%',
  ]);
});

it('sums up the chosen wishes in one line', () => {
  const t = DICTIONARIES.ru;
  const questions = {
    mood: true,
    drinks: [],
    drinkMenu: [{ id: 'a', name: 'Latte', photoUrl: null }],
    note: true,
  };
  const line = (wishes: Partial<ClientAppointment['wishes']>) =>
    wishesSummary({ wishes: { ...none, ...wishes }, wishQuestions: questions }, t);
  expect(line({})).toBe('');
  expect(line({ mood: 'quiet', drink: 'coffee' })).toBe('Кофе, в тишине');
  expect(line({ mood: 'quiet' })).toBe('В тишине');
  expect(line({ drinkId: 'a', note: ' Аллергия ' })).toBe('Latte, Аллергия');
});

it('counts only real differences as unsaved wishes', () => {
  expect(wishesChanged({ ...none }, null)).toBe(false);
  expect(wishesChanged({ ...none, note: ' ' }, none)).toBe(false);
  expect(wishesChanged({ ...none, note: 'x' }, none)).toBe(true);
  expect(wishesChanged({ ...none, drinkId: 'b' }, { ...none, drinkId: 'a' })).toBe(true);
  expect(wishesChanged({ ...none, mood: null }, { ...none, mood: 'chat' })).toBe(true);
});
