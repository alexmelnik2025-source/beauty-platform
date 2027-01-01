import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import {
  birthdayFields,
  birthdayFromFields,
  birthdayText,
  knownBirthday,
  rememberBirthday,
} from '../src/birthday';
import { couponLastDay, formatDate } from '../src/bonus';
import { birthdayWords } from '../src/screens/birthdayWords';

/** "Mój dzień urodzin" (owner 26.12.2026): the day and the month, never the year. */

it('makes "MM-DD" from the day and the month the client typed', () => {
  expect(birthdayFromFields('10', '1')).toEqual({ birthday: '01-10' });
  expect(birthdayFromFields(' 5 ', ' 12 ')).toEqual({ birthday: '12-05' });
  expect(birthdayFromFields('05', '03')).toEqual({ birthday: '03-05' });
  expect(birthdayFromFields('31', '12')).toEqual({ birthday: '12-31' });
  // 29 February is a birthday; 30 February is not.
  expect(birthdayFromFields('29', '2')).toEqual({ birthday: '02-29' });
  expect(birthdayFromFields('30', '2')).toEqual({ problem: 'day' });
  expect(birthdayFromFields('31', '4')).toEqual({ problem: 'day' });
});

it.each([
  ['', '5', 'day'],
  ['0', '5', 'day'],
  ['32', '5', 'day'],
  ['1.5', '5', 'day'],
  ['x', '5', 'day'],
  ['-3', '5', 'day'],
  ['123', '5', 'day'],
  ['10', '', 'month'],
  ['10', '0', 'month'],
  ['10', '13', 'month'],
  ['10', 'maj', 'month'],
  ['', '', 'day'],
])('names the field to correct: day %j, month %j → %s', (day, month, problem) => {
  expect(birthdayFromFields(day, month)).toEqual({ problem });
});

it('fills the fields from the saved date and shows it in the app’s language', () => {
  expect(birthdayFields('01-10')).toEqual({ day: '10', month: '1' });
  expect(birthdayFields('12-05')).toEqual({ day: '5', month: '12' });
  for (const none of [null, undefined, '', '1990-01-10', '13-01', '02-30', 'xx-yy'])
    expect(birthdayFields(none)).toEqual({ day: '', month: '' });
  expect(birthdayText('01-10', 'pl')).toBe('10 stycznia');
  expect(birthdayText('01-10', 'ru')).toBe('10 января');
  expect(birthdayText('01-10', 'uk')).toBe('10 січня');
  expect(birthdayText('01-10', 'en')).toBe('10 January');
  expect(birthdayText('01-10', 'tr')).toBe('10 Ocak');
  expect(birthdayText('01-10', 'sq')).toBe('10 janar');
  expect(birthdayText('02-29', 'sq')).toBe('29 shkurt');
  expect(birthdayText('02-29', 'pl')).toBe('29 lutego');
  expect(birthdayText('12-31', 'ru')).toBe('31 декабря');
  for (const none of [null, undefined, '', '02-30', '00-10'])
    expect(birthdayText(none, 'pl')).toBeNull();
  // Every date the form accepts can be shown again.
  for (let month = 1; month <= 12; month += 1)
    for (let day = 1; day <= 31; day += 1) {
      const made = birthdayFromFields(String(day), String(month));
      if ('problem' in made) continue;
      expect(birthdayFields(made.birthday)).toEqual({ day: String(day), month: String(month) });
      expect(birthdayText(made.birthday, 'pl')).toMatch(new RegExp(`^${day} `));
    }
});

it('has its own words in every language of the client app', () => {
  const locales = ['pl', 'uk', 'ru', 'en', 'tr', 'sq'] as const;
  const added = [
    'lt',
    'de',
    'fr',
    'es',
    'it',
    'pt',
    'lv',
    'et',
    'cs',
    'sk',
    'nl',
    'ro',
    'bg',
    'hr',
    'sl',
    'da',
    'sv',
    'fi',
    'el',
    'hu',
  ] as const;
  expect(Object.keys(birthdayWords).sort()).toEqual([...locales, ...added].sort());
  const keys = Object.keys(birthdayWords.pl) as (keyof typeof birthdayWords.pl)[];
  for (const key of keys) {
    const texts = locales.map((locale) => birthdayWords[locale][key]);
    for (const text of texts) expect(text.trim()).not.toBe('');
    // "День" is the same word in Ukrainian and Russian; everything else differs.
    expect(new Set(texts).size).toBeGreaterThanOrEqual(key === 'day' ? 5 : 6);
    expect(texts.every((text) => text.includes('{date}'))).toBe(key === 'set');
  }
  expect(birthdayWords.pl.title).toBe('Mój dzień urodzin');
  expect(birthdayWords.ru.title).toBe('Мой день рождения');
});

it('saves and removes the birthday with one request to "me"', async () => {
  const calls: { url: string; method?: string; body?: unknown }[] = [];
  const api = new ClientApi(
    'https://api.example',
    { get: async () => 'token', set: async () => {} },
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, body: init?.body && JSON.parse(String(init.body)) });
      const birthday = (JSON.parse(String(init?.body ?? '{}')) as { birthday?: string | null })
        .birthday;
      return new Response(
        JSON.stringify({ id: 'p1', email: 'a@example.com', locale: 'pl', birthday }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }),
  );
  await api.restore();
  calls.length = 0;
  expect((await api.setBirthday('01-10')).birthday).toBe('01-10');
  expect((await api.setBirthday(null)).birthday).toBeNull();
  expect(calls).toEqual([
    { url: 'https://api.example/v1/client/me', method: 'PATCH', body: { birthday: '01-10' } },
    { url: 'https://api.example/v1/client/me', method: 'PATCH', body: { birthday: null } },
  ]);
});

it('a coupon that ends at midnight shows its last day, as the email and the push name it', () => {
  // The birthday gift of a Warsaw salon, valid through 23 January: it ends as the 24th begins.
  const gift = '2027-01-23T23:00:00.000Z';
  const zone = process.env.TZ;
  process.env.TZ = 'Europe/Warsaw';
  try {
    expect(formatDate(gift, 'pl')).toBe(formatDate('2027-01-24T08:00:00Z', 'pl'));
    expect(couponLastDay(gift, 'pl')).toBe(formatDate('2027-01-23T08:00:00Z', 'pl'));
    // Any other time of day is that day.
    expect(couponLastDay('2027-01-12T12:00:00Z', 'ru')).toBe(
      formatDate('2027-01-12T12:00:00Z', 'ru'),
    );
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

it('the row starts from the client the profile already has, then from what was saved since', () => {
  expect(knownBirthday({ id: 'p-known', birthday: '01-10' })).toBe('01-10');
  expect(knownBirthday({ id: 'p-known' })).toBeNull();
  rememberBirthday('p-known', '03-05');
  expect(knownBirthday({ id: 'p-known', birthday: '01-10' })).toBe('03-05');
  rememberBirthday('p-known', null);
  expect(knownBirthday({ id: 'p-known', birthday: '01-10' })).toBeNull();
  // Another account on the same phone is not affected.
  expect(knownBirthday({ id: 'p-other', birthday: '07-07' })).toBe('07-07');
});
