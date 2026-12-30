import { expect, it } from 'vitest';
import { bonusRows, bonusToSave } from '../src/bonusRules';
import { earnServices, earnRows, earnToSave } from '../src/earnRules';
import { EMPTY_REWARD_FULL, rewardToSave } from '../src/rewardEdit';

const rule = { id: 'r', name: 'Bonus', staff: [], weekdays: [1], multiplier: 2, extraPoints: 0 };

it('keeps an omitted return window editable and saves it without a limit', () => {
  const rows = bonusRows(JSON.parse(JSON.stringify({ rules: [rule] })));
  expect(rows[0]?.withinDays).toBe('');
  expect(bonusToSave(rows)).toMatchObject({
    ok: true,
    save: { rules: [{ withinDays: null, weekdays: [1] }] },
  });
});

it('reports a missing bonus name at its row instead of crashing on save', () => {
  const rows = bonusRows(
    JSON.parse(JSON.stringify({ rules: [{ ...rule, name: undefined, withinDays: null }] })),
  );
  expect(bonusToSave(rows)).toEqual({ ok: false, problem: 'name', row: 0 });
});

it('keeps an inactive service searchable and preserves its zero rate when the name is missing', () => {
  const program = JSON.parse('{"earnRules":[{"locationId":"l","serviceId":"cut","points":0}]}');
  const services = earnServices(program, 'l', []);
  expect(services[0]?.name.toLocaleLowerCase('pl')).toBe('cut');
  expect(earnToSave(earnRows(program, 'l'), services)).toEqual({
    ok: true,
    save: { rules: [{ serviceId: 'cut', points: 0 }] },
  });
});

it('does not join separate digits into a higher rate', () => {
  expect(earnToSave({ cut: '1 5' }, [{ id: 'cut', name: 'Cut' }])).toEqual({
    ok: false,
    service: 'Cut',
  });
});

it('checks the API limit of 200 distinct coupon services after removing duplicates', () => {
  const ids = Array.from({ length: 200 }, (_, i) => String(i));
  const form = { ...EMPTY_REWARD_FULL, name: 'Bonus', percent: '5', cost: '1' };
  expect(rewardToSave({ ...form, serviceIds: [...ids, '0'] })).toMatchObject({
    ok: true,
    reward: { serviceIds: ids },
  });
  expect(rewardToSave({ ...form, serviceIds: [...ids, '200'] })).toEqual({
    ok: false,
    problem: 'service',
  });
});
