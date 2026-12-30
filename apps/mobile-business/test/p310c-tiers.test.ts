import { describe, expect, it } from 'vitest';
import type { LoyaltyTiers } from '../src/api';
import { tierRows, tiersToSave } from '../src/tiers';

describe('incomplete customer tiers from the server', () => {
  const base = { id: 'base', name: 'Base', threshold: 0, discountPercent: 0 };
  const gold = { id: 'gold', name: 'Gold', threshold: 50000, discountPercent: 10 };

  function load(fields: Record<string, unknown>) {
    return tierRows({
      basis: 'spend',
      periodDays: 365,
      tiers: [base, { ...gold, ...fields }],
    } as LoyaltyTiers);
  }

  it('does not turn a null spend threshold into a discount for every client', () => {
    const rows = load({ threshold: null });
    expect(tiersToSave('spend', '365', rows.slice(1))).toEqual({
      ok: false,
      problem: 'threshold',
      row: 0,
    });
    expect(rows.map((row) => row.threshold)).toEqual(['0', '']);
  });

  it('keeps a tier with a missing name editable and reports its row', () => {
    const rows = load({ name: undefined });
    expect(tiersToSave('spend', '365', rows)).toEqual({
      ok: false,
      problem: 'name',
      row: 1,
    });
    expect(rows[1]).toEqual({ name: '', threshold: '500', discountPercent: '10' });
  });
});
