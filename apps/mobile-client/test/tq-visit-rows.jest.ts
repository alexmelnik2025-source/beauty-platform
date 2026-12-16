import { expect, it } from '@jest/globals';
import { visitRows } from '../src/screens/visitRows';

it('keeps API order and a single heading across a page boundary', () => {
  const visits = Array.from({ length: 300 }, (_, id) => ({
    id,
    date: new Date(Date.UTC(2026, 11, 30 - Math.floor(id / 3))).toISOString().slice(0, 10),
  }));
  const first = visitRows(visits, 20);
  const expanded = visitRows(visits, 300);
  expect(first).toHaveLength(20);
  expect(expanded.slice(0, 20)).toEqual(first);
  expect(expanded[20]?.startsDay).toBe(false);
  expect(expanded[21]?.startsDay).toBe(true);
  expect(expanded.filter((row) => row.startsDay)).toHaveLength(100);
  expanded.forEach(({ visit }, index) => expect(visit).toBe(visits[index]));
});
it('recomputes day boundaries for filtered or empty lists', () => {
  const a = { date: '2026-12-01' },
    b = { date: '2026-12-02' };
  expect(visitRows([a, b, a], 20).map((row) => row.startsDay)).toEqual([true, true, true]);
  expect(visitRows([a, a], 20).map((row) => row.startsDay)).toEqual([true, false]);
  expect(visitRows([], 20)).toEqual([]);
});
