import { expect, it } from '@jest/globals';
import { visitPrimaryAction, saveVisitLabel } from '../src/screens/visitPrimaryAction';

const start = '2026-12-08T10:00:00Z';
const before = Date.parse(start) - 1;
const base = { start, priceGrosze: 12000, paidAt: null };

it('offers the checkout from the start of the visit and nothing dead before it', () => {
  const confirmed = { ...base, status: 'confirmed' } as const;
  expect(visitPrimaryAction(confirmed, true, before)).toBe('upcoming');
  expect(visitPrimaryAction(confirmed, true, before + 1)).toBe('payment');
  // A price the specialist may not see yet: "came" first, then the sum is known.
  expect(visitPrimaryAction({ ...confirmed, priceGrosze: null }, true, before + 1)).toBe('arrival');
});

it('selects payment only while that change is available', () => {
  expect(visitPrimaryAction({ ...base, status: 'completed' }, true)).toBe('payment');
  expect(visitPrimaryAction({ ...base, status: 'completed', paidAt: start }, true)).toBeNull();
  for (const status of ['cancelled', 'expired', 'held', 'no_show'] as const)
    expect(visitPrimaryAction({ ...base, status }, true)).toBeNull();
  for (const status of ['completed', 'confirmed'] as const)
    expect(visitPrimaryAction({ ...base, status }, false)).toBeNull();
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

it('does not offer checkout when the calendar still allows edits but the completed visit is now read-only', () => {
  // A colleague took over the visit. The newer detail hides both price and payment.
  const detail = { ...base, status: 'completed', priceGrosze: null } as const;
  expect(visitPrimaryAction(detail, true)).toBeNull();
  // A visible zero is a real price, e.g. for a free service with products to settle.
  expect(visitPrimaryAction({ ...detail, priceGrosze: 0 }, true)).toBe('payment');
});
