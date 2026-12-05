import { expect, it, vi } from 'vitest';
import { checkEarnRows } from '../src/screens/EarnRulesSection';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it('does not silently turn two numbers pasted into a service percentage into one', () => {
  const services = [{ id: 'cut', name: 'Strzyżenie' }];
  expect(checkEarnRows({ cut: '1 0' }, services)).toEqual({ invalidId: 'cut' });
  expect(checkEarnRows({ cut: ' 10 ' }, services)).toEqual({
    save: { rules: [{ serviceId: 'cut', points: 10 }] },
  });
});
