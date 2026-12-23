import { expect, it } from 'vitest';
import type { SellerProfile } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { fields, sellerFields, sellerSubmission } from '../src/screens/sellerProfile';
import { checkRequests } from './support/apiRequests';

const data: SellerProfile = {
  seller: {
    id: 'seller/1',
    organizationId: 'org/1',
    locationIds: [],
    version: 4,
    name: 'Studio',
    status: 'verified',
  },
  countries: [],
  permittedCountries: ['PL'],
  agreementVersion: '2',
  profile: {
    sellerType: 'independent',
    legalName: 'Studio',
    registrationNumber: '5566',
    registrationCountry: 'DE',
    legalAddress: 'Markt 1, Berlin',
    vatId: null,
    taxStatus: 'exempt',
    representative: 'Anna Nowak',
    contactEmail: 'anna@example.org',
    contactPhone: '+48500123456',
    returnAddress: 'Polna 5, Warszawa',
    returnCountry: 'PL',
    acceptedAt: '2026-12-01T10:00:00Z',
    acceptedBy: 'previous',
    agreementVersion: '1',
  },
};
const values = sellerFields(data.profile);
const body = sellerSubmission(data, values, true)!;
it('requests fresh consent and sends only editable fields with the current versions', () => {
  expect(sellerSubmission(data, values, false)).toBeNull();
  expect(
    sellerSubmission({ ...data, seller: { ...data.seller, status: 'blocked' } }, values, true),
  ).toBeNull();
  expect(sellerSubmission(data, sellerFields(null), true)).toBeNull();
  expect(Object.keys(body).sort()).toEqual(
    [...fields, 'agreementVersion', 'version', 'acceptAgreement'].sort(),
  );
  expect(body).toMatchObject({
    vatId: null,
    registrationCountry: 'DE',
    returnCountry: 'PL',
    version: 4,
    agreementVersion: '2',
    acceptAgreement: true,
  });
});
it.each(Object.values(DICTIONARIES))(
  'labels every type, field and verification state',
  ({ sellerProfile }) => {
    expect(Object.keys(sellerProfile.types)).toHaveLength(7);
    expect(Object.keys(sellerProfile.statuses)).toHaveLength(6);
    for (const field of fields) expect(sellerProfile.fields[field]).toBeTruthy();
  },
);
const path = '/v1/organizations/org%2F1/sellers';
const profile = path + '/seller%2F1/profile';
checkRequests('shop owner', 'pl', [
  { name: 'list', method: 'GET', path, call: (api) => api.sellers('org/1') },
  {
    name: 'draft',
    method: 'POST',
    path,
    body: { name: 'Studio', locationIds: ['location'] },
    call: (api) => api.createSeller('org/1', 'location', 'Studio'),
  },
  {
    name: 'profile',
    method: 'GET',
    path: profile,
    call: (api) => api.sellerProfile('org/1', 'seller/1'),
  },
  {
    name: 'submit',
    method: 'PUT',
    path: profile,
    body,
    call: (api) => api.submitSellerProfile('org/1', 'seller/1', body),
  },
]);
