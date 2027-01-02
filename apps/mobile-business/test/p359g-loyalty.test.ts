import { expect, it } from 'vitest';
import type { LoyaltyProgram } from '../src/api';
import { rulesForm, rulesToSave } from '../src/loyalty';

const program: LoyaltyProgram = {
  enabled: true,
  mode: 'stamps',
  stampsPerVisit: 0,
  pointsPerUnit: 100_000,
  spendUnitGrosze: 1,
  minSpendGrosze: 0,
  pointsValidityDays: 30,
  maxDiscountPercent: 50,
  allowStacking: false,
  marketplaceEnabled: false,
  earnRules: [],
  version: 7,
};

it.each([0, 100_000])(
  'switches to %i points per grosz without overwriting zero stamps',
  (points) => {
    const result = rulesToSave(program, {
      ...rulesForm(program),
      mode: 'points',
      pointsPerUnit: String(points),
      stampsPerVisit: '10',
    });
    expect(result).toMatchObject({
      ok: true,
      save: { mode: 'points', pointsPerUnit: points, spendUnitGrosze: 1, stampsPerVisit: 0 },
    });
  },
);

it.each([0, 100])(
  'switches to %i stamps without applying an out-of-range points draft',
  (stamps) => {
    const current: LoyaltyProgram = { ...program, mode: 'points' };
    const draft = {
      ...rulesForm(current),
      pointsPerUnit: '100001',
      stampsPerVisit: String(stamps),
    };
    expect(rulesToSave(current, draft)).toEqual({ ok: false, problem: 'pointsPerUnit' });
    expect(rulesToSave(current, { ...draft, mode: 'stamps' })).toMatchObject({
      ok: true,
      save: { mode: 'stamps', stampsPerVisit: stamps, pointsPerUnit: 100_000 },
    });
  },
);
