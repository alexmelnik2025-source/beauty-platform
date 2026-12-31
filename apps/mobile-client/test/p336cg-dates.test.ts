import { expect, it, vi } from 'vitest';
import type { ClientAppointment } from '../src/api';
import {
  birthdayFields,
  birthdayFromFields,
  birthdayText,
  knownBirthday,
  rememberBirthday,
} from '../src/birthday';
import { visitDue } from '../src/visitDue';

it('keeps leap birthdays on February 29 across local midnight in a non-leap year', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2027-02-28T23:59:59+01:00'));
    expect(birthdayFromFields(' 29 ', '2')).toEqual({ birthday: '02-29' });
    expect(birthdayText('02-29', 'pl')).toBe('29 lutego');
    vi.advanceTimersByTime(1000);
    expect(birthdayText('02-29', 'pl')).toBe('29 lutego');
    expect(birthdayFields('02-29')).toEqual({ day: '29', month: '2' });
    expect(birthdayFromFields('30', '02')).toEqual({ problem: 'day' });
  } finally {
    vi.useRealTimers();
  }
});

it.each([null, undefined, '', '  ', '02-', '02-30', '2028-02-29'])(
  'leaves invalid profile date %j empty',
  (birthday) => {
    expect(birthdayFields(birthday)).toEqual({ day: '', month: '' });
    expect(birthdayText(birthday, 'ru')).toBeNull();
    expect(knownBirthday({ id: 'empty', birthday })).toBeNull();
  },
);

it('keeps a cleared birthday separate from another account with the same original date', () => {
  const person = { id: 'first', birthday: '02-29' };
  // The row reads the profile before it saves a change.
  expect(knownBirthday(person)).toBe('02-29');
  rememberBirthday(person.id, null);
  expect(knownBirthday(person)).toBeNull();
  expect(knownBirthday({ ...person, id: 'second' })).toBe('02-29');
  expect(birthdayFromFields('', '2')).toEqual({ problem: 'day' });
  expect(birthdayFromFields('29', ' ')).toEqual({ problem: 'month' });
});

it('counts products once and clamps overpayment even without visit dates', () => {
  const service = { priceGrosze: 10001 } as ClientAppointment['service'];
  expect(visitDue({ service } as ClientAppointment)).toBe(10001);
  const visit = { service, discountGrosze: 1001, reservedBonusGrosze: 4000, paidBonusGrosze: 5100 };
  expect(visitDue(visit)).toBe(0);
  expect(visitDue(visit, 101)).toBe(1);
});
