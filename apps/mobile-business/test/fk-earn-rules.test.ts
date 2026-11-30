import { expect, it, vi } from 'vitest';
import { checkEarnRows } from '../src/screens/EarnRulesSection';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const services = [
  { id: 'a', name: 'Broda' },
  { id: 'b', name: 'Broda' },
];
it.each(['-1', '0.5', '1,5', '100001'])('identifies the exact field for %s', (invalid) => {
  expect(checkEarnRows({ a: '2', b: invalid }, services)).toEqual({ invalidId: 'b' });
});

it.each(['', '   '])('keeps inherited, zero and maximum awards distinct', (blank) => {
  expect(checkEarnRows({ a: blank, b: '0' }, services)).toEqual({
    save: { rules: [{ serviceId: 'b', points: 0 }] },
  });
  expect(checkEarnRows({ a: '100000', b: blank }, services)).toEqual({
    save: { rules: [{ serviceId: 'a', points: 100000 }] },
  });
});
