import { expect, it } from '@jest/globals';
import { earnRows, earnServices, earnToSave } from '../src/earnRules';
import { earnGroups, replaceEarnGroup } from '../src/loyalty';

const active = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: 'Same name' }));
const program = {
  earnRules: [
    ['a', 5],
    ['b', 5],
    ['c', 0],
    ['hidden', 3],
  ]
    .map(([serviceId, points]) => ({
      serviceId: String(serviceId),
      serviceName: String(serviceId),
      locationId: 'here',
      points: Number(points),
    }))
    .concat({ serviceId: 'elsewhere', serviceName: 'Other', locationId: 'there', points: 10 }),
};
const services = earnServices(program, 'here', active);
const rows = earnRows(program, 'here');

it('round trips explicit rules by ID, including zero and inactive services, within the current salon', () => {
  const groups = earnGroups(services, rows);
  expect(groups.map((g) => [g.rate, g.services.map((s) => s.id)])).toEqual([
    [5, ['a', 'b']],
    [3, ['hidden']],
    [null, ['d']],
    [0, ['c']],
  ]);
  let result = {};
  for (const g of groups)
    if (g.rate !== null)
      result = replaceEarnGroup(
        result,
        null,
        String(g.rate),
        g.services.map((s) => s.id),
      );
  expect(earnToSave(result, services)).toEqual({
    ok: true,
    save: {
      rules: [
        { serviceId: 'a', points: 5 },
        { serviceId: 'b', points: 5 },
        { serviceId: 'hidden', points: 3 },
        { serviceId: 'c', points: 0 },
      ],
    },
  });
});
it('moves between groups, merges equal rates and restores unchecked services to the general rate', () => {
  const next = replaceEarnGroup(rows, 5, '3', ['a', 'c']);
  expect(next).toEqual({ a: '3', c: '3', hidden: '3' });
  expect(earnGroups(services, next).map((g) => g.rate)).toEqual([3, null]);
  expect(replaceEarnGroup(next, 3, '3', [])).toEqual({});
  expect(rows).toEqual({ a: '5', b: '5', c: '0', hidden: '3' });
});
it('creates an exclusion without changing other groups and always exposes the general rate', () => {
  const next = replaceEarnGroup(rows, null, '0', ['d']);
  expect(earnGroups(services, next).find((g) => g.rate === null)?.services).toEqual([]);
  expect(next).toEqual({ ...rows, d: '0' });
});
