import { expect, it, jest } from '@jest/globals';
import { DICTIONARIES, LOCALES, fill } from '../src/i18n';
import { baseConnectionLabel } from '../src/screens/BaseStatusCard';
import { shippingSwitchState } from '../src/screens/ShippingSettingsCard';

jest.mock('../src/screens/HistoryScreen', () => ({ SalonReadCache: class {} }));
jest.mock('../src/screens/SetupCard', () => ({}));
jest.mock('../src/screens/SalonsScreen', () => ({}));
jest.mock('react-native', () => jest.requireActual('react-native-web'));

it.each([true, false])(
  'restores confirmed shipping %s and retains the failed draft',
  (confirmed) => {
    const draft = !confirmed;
    expect(shippingSwitchState(confirmed, draft, false)).toEqual({
      enabled: draft,
      checked: draft,
      retryToggle: false,
    });
    expect(shippingSwitchState(confirmed, draft, true)).toEqual({
      enabled: draft,
      checked: confirmed,
      retryToggle: true,
    });
    expect(shippingSwitchState(draft, null, false)).toEqual({
      enabled: draft,
      checked: draft,
      retryToggle: false,
    });
  },
);

it('does not present a price failure as a switch change', () => {
  expect(shippingSwitchState(true, null, true)).toEqual({
    enabled: true,
    checked: true,
    retryToggle: false,
  });
});

it.each(LOCALES)('keeps the Base token hint and omits only the empty counter in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const label = (importedProducts: number) =>
    baseConnectionLabel({ tokenHint: '1234', importedProducts }, t);
  expect(label(0)).toContain('1234');
  expect(label(0)).not.toContain('0');
  expect(label(2)).toBe(fill(t.shop.base.connected, { hint: '1234', n: '2' }));
});
