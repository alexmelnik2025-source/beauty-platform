import { expect, it } from 'vitest';
import { pl } from '../src/locales/pl';
import { weekDayDescription, weekSummary } from '../src/week';

it('keeps empty days in order and distinguishes a free working day from a closed one', () => {
  const days = weekSummary(
    {
      location: {
        id: 'loc',
        name: 'Salon',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        slotStepMinutes: 15,
      },
      from: '2026-10-19',
      to: '2026-10-25',
      appointments: [],
      timeOff: [],
      blocks: [],
      staff: [
        { id: 'a', displayName: 'Anna', days: [] },
        {
          id: 'b',
          displayName: 'Ola',
          days: [
            { date: '2026-10-20', intervals: [] },
            { date: '2026-10-25', intervals: [{ start: '00:00', end: '06:00' }] },
          ],
        },
      ],
    },
    '2026-10-19',
  );
  expect(days.map((day) => [day.date, weekDayDescription(day, pl.week)])).toEqual([
    ['2026-10-19', 'Brak wizyt · nikt nie pracuje'],
    ['2026-10-20', 'Brak wizyt · nikt nie pracuje'],
    ['2026-10-21', 'Brak wizyt · nikt nie pracuje'],
    ['2026-10-22', 'Brak wizyt · nikt nie pracuje'],
    ['2026-10-23', 'Brak wizyt · nikt nie pracuje'],
    ['2026-10-24', 'Brak wizyt · nikt nie pracuje'],
    ['2026-10-25', 'Brak wizyt · pracują: 1'],
  ]);
});

it('includes the overnight visit span, waiting visits and working staff in the day label', () => {
  expect(
    weekDayDescription(
      {
        date: '2026-10-24',
        visits: 2,
        waiting: 1,
        span: '22:30–00:15',
        working: 2,
      },
      pl.week,
    ),
  ).toBe('wizyty: 2 · 22:30–00:15 · czekają: 1 · pracują: 2');
});
