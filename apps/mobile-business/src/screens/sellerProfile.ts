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

const sellerTypes: readonly SubmitSellerProfile['sellerType'][] = [
  'salon',
  'barbershop',
  'independent',
  'online_store',
  'distributor',
  'manufacturer',
  'brand_store',
];

function selectableType(value: string) {
  return sellerTypes.find((type) => type === value);
}

export function sellerFields(profile: SellerProfile['profile']) {
  return Object.fromEntries(
    fields.map((key) => {
      const value = profile?.[key];
      if (typeof value !== 'string') return [key, ''];
      return [key, key === 'sellerType' ? (selectableType(value) ?? '') : value];
    }),
  ) as Record<Field, string>;
}

export function sellerSubmission(
  data: SellerProfile,
  values: Record<Field, string>,
  accepted: boolean,
): SubmitSellerProfile | null {
  const sellerType = selectableType(values.sellerType);
  if (!accepted || !sellerType || data.seller.status === 'blocked') return null;
  return {
    ...values,
    sellerType,
    vatId: values.vatId.trim() || null,
    version: data.seller.version,
    agreementVersion: data.agreementVersion,
    acceptAgreement: true,
  };
}
