import { expect, it } from 'vitest';
import type { SellerProfile } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { sellerFields, sellerSubmission } from '../src/screens/sellerProfile';

const data: SellerProfile = {
  seller: {
    id: 'seller',
    organizationId: 'org',
    name: 'Studio',
    status: 'draft',
    locationIds: [],
    version: 1,
  },
  countries: [],
  permittedCountries: [],
  profile: null,
  agreementVersion: '1',
};

function readProfile(fields: Record<string, unknown>) {
  return sellerFields(fields as SellerProfile['profile']);
}

it('keeps form fields safe to trim when the server returns non-text values', () => {
  const values = readProfile({ registrationNumber: 123, vatId: false, legalName: 'Studio' });
  expect(values.registrationNumber.trim()).toBe('');
  expect(values.legalName).toBe('Studio');
  expect(sellerSubmission(data, { ...values, sellerType: 'salon' }, true)?.vatId).toBeNull();
});

it.each(['unknown', '  ', 'constructor'])(
  'requires a new selection for an unlisted seller type %j',
  (sellerType) => {
    const values = readProfile({ sellerType });
    expect(values.sellerType).toBe('');
    expect(sellerSubmission(data, { ...values, sellerType }, true)).toBeNull();
  },
);

it.each(Object.keys(DICTIONARIES.pl.sellerProfile.types))(
  'preserves the selectable type %s',
  (sellerType) => {
    const values = readProfile({ sellerType, vatId: ' PL123 ' });
    expect(sellerSubmission(data, values, true)).toMatchObject({ sellerType, vatId: 'PL123' });
  },
);
