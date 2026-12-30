import { expect, it } from 'vitest';
import type { Calendar, StaffList } from '../src/api';
import { calendarForTeam } from '../src/calendarColumns';
import { statementLabels } from '../src/screens/myStatementLabels';

const statements = [
  [
    'pl',
    'Moje rozliczenie',
    'Do wypłaty',
    'Prowizja',
    'Prowizja od produktów',
    'Brak wizyt w tym miesiącu',
    'Brak dostępu do rozliczenia.',
  ],
  [
    'en',
    'My statement',
    'To be paid',
    'Commission',
    'Commission on products',
    'No visits this month.',
    'You don’t have access to this statement.',
  ],
  [
    'uk',
    'Мій розрахунок',
    'До виплати',
    'Комісія',
    'Комісія з товарів',
    'У цьому місяці візитів немає.',
    'У вас немає доступу до розрахунку.',
  ],
  [
    'ru',
    'Мой расчёт',
    'К выплате',
    'Комиссия',
    'Комиссия с товаров',
    'В этом месяце визитов нет.',
    'У вас нет доступа к расчёту.',
  ],
] as const;

it.each(statements)(
  'labels statement amounts and unavailable states in %s',
  (locale, title, payout, commission, products, empty, denied) => {
    expect(statementLabels[locale]).toMatchObject({
      title,
      payout,
      commission,
      commissionPercent: commission + ' ({percent}%)',
      productCommission: products + ' ({percent}%)',
      empty,
      denied,
    });
  },
);

const salon = { role: 'staff', locationId: 'local' } as const;
const mine = { id: 'b', displayName: 'Ben', days: [{ date: '2026-12-30', intervals: [] }] };
const visit = { id: 'own', staff: { id: 'b' } };

it('keeps the only scheduled column in both staff views without a directory', () => {
  const day = { staff: [mine], appointments: [visit] } as unknown as Calendar;
  for (const everyone of [false, true]) {
    expect(calendarForTeam(day, [], salon, 'b', everyone)).toMatchObject({
      staff: [mine],
      appointments: [visit],
    });
  }
});

it('switches from personal visits to the team with own shifts first and colleagues in directory order', () => {
  const team = ['a', 'b', 'c'].map((id, sortOrder) => ({
    id,
    sortOrder,
    displayName: id,
    active: true,
    locationId: 'local',
  })) as StaffList;
  const other = { id: 'other', staff: { id: 'a' } };
  const day = {
    staff: [{ id: 'c' }, mine],
    appointments: [other, { staff: null }, visit],
  } as unknown as Calendar;
  expect(calendarForTeam(day, team, salon, 'b')).toMatchObject({
    staff: [mine],
    appointments: [visit],
  });
  const all = calendarForTeam(day, team, salon, 'b', true);
  expect(all.staff).toEqual([
    mine,
    { id: 'a', displayName: 'a', days: [] },
    { id: 'c', displayName: 'c', days: [] },
  ]);
  expect(all.appointments).toEqual([other, visit]);
});
