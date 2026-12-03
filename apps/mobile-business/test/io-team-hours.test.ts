import { describe, expect, it } from 'vitest';
import { specialBody, weeklyBody } from '../src/hours';

describe('staff hours at midnight', () => {
  it.each(['22:00–02:00', '18:30–18:00', '00:00–00:00', '22:00–24:01'])(
    'flags the day containing %s in weekly and special hours',
    (input) => {
      expect(weeklyBody({ 1: '09–17', 7: input })).toEqual({ ok: false, weekday: 7 });
      expect(specialBody(input)).toEqual({ ok: false, problem: 'bad' });
    },
  );

  it('accepts a shift split at the Sunday/Monday boundary and leaves other days off', () => {
    expect(weeklyBody({ 7: '22–24', 1: '00–02' })).toEqual({
      ok: true,
      days: [
        { weekday: 1, intervals: [{ start: '00:00', end: '02:00' }] },
        { weekday: 7, intervals: [{ start: '22:00', end: '24:00' }] },
      ],
    });
  });
});
