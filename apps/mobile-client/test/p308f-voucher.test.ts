import { expect, it } from 'vitest';
import { spacedCode, typedAmount } from '../src/voucherBuy';
import { voucherLookupCode } from '../src/voucherCode';

const offer = {
  presetsGrosze: [2_000],
  minGrosze: 5_000,
  maxGrosze: 200_000,
  validMonths: 12,
};

it('never accepts a zero amount even with invalid salon settings', () => {
  expect(typedAmount('0', { ...offer, minGrosze: 0 })).toBeNull();
  expect(typedAmount('000', { ...offer, presetsGrosze: [0] })).toBeNull();
});

it('does not join separate numbers into a larger purchase', () => {
  expect(typedAmount('50 0', offer)).toBeNull();
  expect(typedAmount('50\n20', { ...offer, maxGrosze: 600_000 })).toBeNull();
  expect(typedAmount(' 2\u202f000 ', offer)).toBe(200_000);
  expect(typedAmount(' 20 ', offer)).toBe(2_000);
});

it('groups printed codes once for display and copying', () => {
  const formatted = spacedCode(' jqXv - kcDz\u00a012 ');
  expect(formatted).toBe('JQXV KCDZ 12');
  expect(spacedCode(formatted)).toBe(formatted);
  expect(voucherLookupCode(formatted)).toBe('JQXVKCDZ12');
  expect(voucherLookupCode(' jqXv - kcDz ')).toBe('JQXV-KCDZ');
});

it('does not turn unsupported characters into a different valid code', () => {
  expect(voucherLookupCode(spacedCode('abßc'))).toBeNull();
});
