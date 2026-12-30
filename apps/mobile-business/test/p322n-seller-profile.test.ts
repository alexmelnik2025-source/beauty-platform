import { expect, it } from 'vitest';
import type { SellerProfile } from '../src/api';
import { sellerFields, sellerSubmission } from '../src/screens/sellerProfile';

const seller = { version: 1, status: 'draft' };
const values = { ...sellerFields(null), sellerType: 'salon' };
it.each([
  undefined,
  { ...seller, version: undefined },
  { ...seller, version: 0 },
  { ...seller, version: 1.5 },
])('does not build a submission without a valid seller version (%#)', (entry) => {
  expect(
    sellerSubmission({ seller: entry, agreementVersion: '1' } as SellerProfile, values, true),
  ).toBeNull();
});
it.each([undefined, '   '])('requires the current agreement version (%#)', (agreementVersion) => {
  expect(sellerSubmission({ seller, agreementVersion } as SellerProfile, values, true)).toBeNull();
});
