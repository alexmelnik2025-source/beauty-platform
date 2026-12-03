import { expect, it, vi } from 'vitest';
import { voucherLookupCode } from '../src/screens/VoucherCheck';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));

it('applies the length limit to the code after removing printed separators', () => {
  expect(voucherLookupCode('     abcd   -   efgh     ')).toBe('ABCD-EFGH');
  const grouped = 'a234-'.repeat(4) + 'b678';
  expect(voucherLookupCode(grouped)).toBe('A234'.repeat(4) + 'B678');
  expect(voucherLookupCode(grouped + 'x')).toBeNull();
});

it.each(['a!?b', 'abßc', '1 - 2 - 3'])('rejects %j without looking up another code', (input) => {
  expect(voucherLookupCode(input)).toBeNull();
});
