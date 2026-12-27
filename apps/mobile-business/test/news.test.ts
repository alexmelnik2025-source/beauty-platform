import { describe, expect, it } from 'vitest';
import type { Notice } from '../src/notifications';
import { isNews, newsRows, shownStaff } from '../src/notifications';
import { DICTIONARIES, fill } from '../src/i18n';
import { pluralForm } from '../src/plural';

const notice = (
  id: string,
  createdAt: string,
  type: Notice['type'] = 'appointment.booked',
  date = '2026-12-26',
): Notice => ({
  id,
  organizationId: 'org',
  type,
  appointmentId: null,
  read: false,
  createdAt,
  data: { locationId: 'loc', date, time: '10:00' },
});
const today = '2026-12-26';
const brief = (list: Notice[], zone = 'Europe/Warsaw') =>
  newsRows(list, today, zone, 'ru').map((row) =>
    'group' in row
      ? row.group
      : [row.notice.id, row.arrived, row.first && 'first', row.last && 'last']
          .filter(Boolean)
          .join(' '),
  );

describe('news by day', () => {
  it('groups by the days of the salon, not of the phone or UTC', () => {
    const list = [
      notice('a', '2026-12-26T22:13:00Z'),
      notice('b', '2026-12-25T23:00:00Z'),
      notice('c', '2026-12-25T22:59:00Z'),
      notice('d', '2026-12-24T23:00:00Z'),
      notice('e', '2026-12-24T22:59:00Z'),
      notice('f', '2025-12-26T12:00:00Z'),
    ];
    expect(brief(list)).toEqual([
      'today',
      'a 23:13 first',
      'b 00:00 last',
      'yesterday',
      'c 23:59 first',
      'd 00:00 last',
      'earlier',
      'e 24.12 first',
      'f 26.12 last',
    ]);
    expect(brief(list.slice(1, 3), 'America/New_York')).toEqual([
      'yesterday',
      'b 18:00 first',
      'c 17:59 last',
    ]);
    // The zone is unknown to the phone: the default one, as elsewhere in the app.
    expect(brief(list, 'Mars/Base')).toEqual(brief(list));
  });

  it('leaves out empty groups; a row ahead of the phone clock is new, a broken date is old', () => {
    expect(brief([])).toEqual([]);
    expect(brief([notice('a', '2026-12-27T08:00:00Z')])).toEqual(['today', 'a 09:00 first last']);
    expect(brief([notice('a', 'broken')])).toEqual(['earlier', 'a first last']);
  });

  it('hides visits not closed and the plan of a day already over', () => {
    const at = '2026-12-26T07:30:00Z';
    const list = [
      notice('unclosed', at, 'visits.unclosed'),
      notice('plan', at, 'summary.morning'),
      notice('old plan', at, 'summary.morning', '2026-12-25'),
      notice('old booking', at, 'appointment.booked', '2026-12-01'),
    ];
    expect(list.filter((n) => isNews(n, today)).map((n) => n.id)).toEqual(['plan', 'old booking']);
    expect(brief(list)).toEqual(['today', 'plan 08:30 first', 'old booking 08:30 last']);
    expect(isNews(list[1]!, '2026-12-27')).toBe(false);
  });
});

it('names the specialist to owners, and to a specialist only a colleague', () => {
  const of = (type: Notice['type'], staffName: string): Notice => {
    const row = notice('n', '2026-12-26T07:30:00Z', type);
    return { ...row, data: { ...row.data, staffName } };
  };
  const [booked, moved] = [
    of('appointment.booked', 'Ilian'),
    of('appointment.rescheduled', 'Ilian'),
  ];
  for (const row of [booked, moved]) {
    expect(shownStaff(row, undefined)).toBe('Ilian');
    expect(shownStaff(row, 'Ilian')).toBeUndefined();
    expect(shownStaff(row, null)).toBeUndefined();
  }
  expect(shownStaff(moved, 'Kasia')).toBe('Ilian');
  // The name as it was before the specialist changed it.
  expect(shownStaff(booked, 'Ilian Nowy')).toBeUndefined();
});

it.each([
  [
    'pl',
    [
      'Niezamknięta 1 wizyta',
      'Niezamknięte 3 wizyty',
      'Niezamkniętych 16 wizyt',
      'Niezamkniętych 21 wizyt',
    ],
  ],
  [
    'en',
    ['1 visit not closed', '3 visits not closed', '16 visits not closed', '21 visits not closed'],
  ],
  [
    'uk',
    ['Не закрито 1 візит', 'Не закрито 3 візити', 'Не закрито 16 візитів', 'Не закрито 21 візит'],
  ],
  [
    'ru',
    ['Не закрыт 1 визит', 'Не закрыто 3 визита', 'Не закрыто 16 визитов', 'Не закрыт 21 визит'],
  ],
] as const)('counts visits to close in %s', (locale, expected) => {
  const { count } = DICTIONARIES[locale].notifications.openVisits;
  expect([1, 3, 16, 21].map((n) => fill(count[pluralForm(locale, n)], { n: String(n) }))).toEqual(
    expected,
  );
});
