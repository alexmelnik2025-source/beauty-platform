import { ApiError, type BusinessApi, type SellerProfile, type SubmitSellerProfile } from '../api';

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
  const seller = data?.seller;
  if (
    !accepted ||
    !sellerType ||
    !seller ||
    !['draft', 'pending', 'needs_data', 'verified', 'rejected'].includes(seller.status) ||
    !Number.isSafeInteger(seller.version) ||
    seller.version < 1 ||
    typeof data.agreementVersion !== 'string' ||
    !data.agreementVersion.trim()
  )
    return null;
  return {
    ...values,
    sellerType,
    vatId: values.vatId.trim() || null,
    version: seller.version,
    agreementVersion: data.agreementVersion,
    acceptAgreement: true,
  };
}

type ProfileApi = Pick<BusinessApi, 'sellerProfile' | 'submitSellerProfile'>;

// The form unmounts on collapse. Keep only the completion signal, never the submitted fields.
const pending = new WeakMap<ProfileApi, Map<string, Promise<void>>>();

export async function submitSellerProfile(
  api: ProfileApi,
  orgId: string,
  id: string,
  body: SubmitSellerProfile,
) {
  const key = JSON.stringify([orgId, id]);
  const writes = pending.get(api) ?? new Map<string, Promise<void>>();
  // Use the form's existing conflict path so it keeps any edits instead of reporting a false save.
  if (writes.has(key)) throw new ApiError(409, 'Seller profile submission in progress');
  const request = api.submitSellerProfile(orgId, id, body);
  const release = () => {
    writes.delete(key);
  };
  writes.set(key, request.then(release, release));
  pending.set(api, writes);
  return request;
}

export async function readSellerProfile(
  api: ProfileApi,
  orgId: string,
  id: string,
  signal: AbortSignal,
) {
  const key = JSON.stringify([orgId, id]);
  const writes = pending.get(api);
  while (writes?.has(key)) {
    await writes.get(key);
  }
  // Even a failed PUT may have reached the server. Always read the current version.
  if (signal.aborted) throw new Error('Screen closed');
  return api.sellerProfile(orgId, id, signal);
}
