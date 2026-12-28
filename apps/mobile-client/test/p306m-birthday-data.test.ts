import { expect, it } from 'vitest';
import {
  birthdayFields,
  birthdayFromFields,
  birthdayText,
  knownBirthday,
  rememberBirthday,
} from '../src/birthday';
import { birthdayWords } from '../src/screens/birthdayWords';

it.each(['   ', '', '02-30', '02-', '00-01'])(
  'treats %j as absent for both the summary and the remove button',
  (birthday) => {
    const person = { id: 'profile', birthday };
    expect(birthdayText(birthday, 'pl')).toBeNull();
    expect(birthdayFields(birthday)).toEqual({ day: '', month: '' });
    expect(knownBirthday(person)).toBeNull();
  },
);

it('does not show a remove button for an invalid cached response', () => {
  rememberBirthday('invalid-response', '02-30');
  expect(knownBirthday({ id: 'invalid-response' })).toBeNull();
});

it.each(['', '  '])('does not share a cached date between profiles without an ID (%j)', (id) => {
  rememberBirthday(id, '01-01');
  expect(knownBirthday({ id, birthday: '02-29' })).toBe('02-29');
  expect(knownBirthday({ id })).toBeNull();
});

it('keeps February 29 and the correct month form in the birthday summary', () => {
  expect(birthdayFromFields('29', '02')).toEqual({ birthday: '02-29' });
  rememberBirthday('leap', '02-29');
  const date = knownBirthday({ id: 'leap' });
  expect(birthdayFields(date)).toEqual({ day: '29', month: '2' });
  for (const [locale, text] of [
    ['pl', '29 lutego'],
    ['en', '29 February'],
    ['uk', '29 лютого'],
    ['ru', '29 февраля'],
    ['tr', '29 Şubat'],
    ['sq', '29 shkurt'],
  ] as const) {
    expect(birthdayText(date, locale)).toBe(text);
    expect(birthdayWords[locale].set).toContain('{date}');
  }
});
