import { expect, it } from '@jest/globals';
import { visitPrimaryAction, saveVisitLabel } from '../src/screens/visitPrimaryAction';

it('selects arrival or payment only while that change is available', () => {
  expect(visitPrimaryAction({ status: 'confirmed', paidAt: null }, true)).toBe('arrival');
  expect(visitPrimaryAction({ status: 'completed', paidAt: null }, true)).toBe('payment');
  expect(visitPrimaryAction({ status: 'completed', paidAt: '2026-12-08' }, true)).toBeNull();
  for (const status of ['cancelled', 'expired', 'held', 'no_show'] as const)
    expect(visitPrimaryAction({ status, paidAt: null }, true)).toBeNull();
  for (const status of ['completed', 'confirmed'] as const)
    expect(visitPrimaryAction({ status, paidAt: null }, false)).toBeNull();
});

it.each<[number, string]>([
  [12000, '120 zł'],
  [12050, '120,50 zł'],
  [0, '0 zł'],
])('shows the selected service price of %i grosze', (amount, label) => {
  expect(saveVisitLabel('Zapisz wizytę', amount, 'PLN', 'pl').replace(/\s/g, ' ')).toBe(
    'Zapisz wizytę · ' + label,
  );
});
