import type { SellerProfile, SubmitSellerProfile } from '../api';

export const fields = [
  'sellerType',
  'legalName',
  'registrationNumber',
  'registrationCountry',
  'legalAddress',
  'taxStatus',
  'vatId',
  'representative',
  'contactEmail',
  'contactPhone',
  'returnCountry',
  'returnAddress',
] as const;
export type Field = (typeof fields)[number];

export function sellerFields(profile: SellerProfile['profile']) {
  return Object.fromEntries(fields.map((key) => [key, profile?.[key] ?? ''])) as Record<
    Field,
    string
  >;
}

export function sellerSubmission(
  data: SellerProfile,
  values: Record<Field, string>,
  accepted: boolean,
): SubmitSellerProfile | null {
  const sellerType = values.sellerType;
  if (!accepted || !sellerType || data.seller.status === 'blocked') return null;
  return {
    ...values,
    sellerType: sellerType as SubmitSellerProfile['sellerType'],
    vatId: values.vatId.trim() || null,
    version: data.seller.version,
    agreementVersion: data.agreementVersion,
    acceptAgreement: true,
  };
}
