import { expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { shippingSaveErrors } from '../src/screens/ShippingSettingsCard';

vi.mock('react-native', () => vi.importActual('react-native-web'));

function validation(...paths: string[]) {
  return new ApiError(
    400,
    'Invalid',
    'VALIDATION_ERROR',
    paths.map((path) => ({ path, message: 'Invalid' })),
  );
}

it.each(LOCALES)('keeps the note error independent of other validation details in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const fields = ['shippingNote', 'shippingPriceGrosze', 'freeShippingFromGrosze'];
  const expected = {
    shippingNote: t.error.generic,
    shippingPriceGrosze: t.shipping.invalidAmount,
    freeShippingFromGrosze: t.shipping.invalidAmount,
  };
  expect(shippingSaveErrors(validation(...fields), true, t)).toEqual(expected);
  for (const unrelated of ['email', 'phone']) {
    expect(shippingSaveErrors(validation(unrelated, ...fields), true, t)).toEqual(expected);
  }
});

it.each(LOCALES)('targets only the rejected visible field in %s', (locale) => {
  const t = DICTIONARIES[locale];
  for (const field of ['shippingPriceGrosze', 'freeShippingFromGrosze', 'shippingNote']) {
    const error = validation(field);
    expect(shippingSaveErrors(error, true, t)).toEqual({
      [field]: field === 'shippingNote' ? t.error.generic : t.shipping.invalidAmount,
    });
    expect(shippingSaveErrors(error, false, t)).toEqual({ form: t.error.generic });
  }
});

it('keeps incomplete, non-validation and offline failures at form level', () => {
  const t = DICTIONARIES.pl;
  const conflict = new ApiError(
    409,
    'Conflict',
    undefined,
    validation('shippingPriceGrosze').details,
  );
  for (const cause of [validation(), validation('version'), conflict]) {
    expect(shippingSaveErrors(cause, true, t)).toEqual({ form: t.error.generic });
  }
  expect(shippingSaveErrors(new OfflineError(), true, t)).toEqual({ form: t.error.network });
});
