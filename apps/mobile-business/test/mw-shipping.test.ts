import { expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { shippingSaveErrors } from '../src/screens/ShippingSettingsCard';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it.each(LOCALES)('shows all server amount errors at their fields in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const error = new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [
    { path: 'version', message: 'Invalid' },
    { path: 'shippingPriceGrosze', message: 'Invalid' },
    { path: 'freeShippingFromGrosze', message: 'Invalid' },
  ]);
  expect(shippingSaveErrors(error, true, t)).toEqual({
    shippingPriceGrosze: t.shipping.invalidAmount,
    freeShippingFromGrosze: t.shipping.invalidAmount,
  });
  expect(shippingSaveErrors(error, false, t)).toEqual({ form: t.error.generic });
  expect(shippingSaveErrors(new TypeError(), true, t)).toEqual({ form: t.error.network });
});
