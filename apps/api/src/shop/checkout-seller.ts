import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import type { Prisma } from '../generated/prisma/client';

export const checkoutSeller = responseSchema(
  'CheckoutSeller',
  z.strictObject({
    legalName: z.string(),
    registrationNumber: z.string(),
    registrationCountry: z.string(),
    legalAddress: z.string(),
  }),
).optional();

// Never load the representative, contacts or agreement into a public offer.
const sellerSelect = {
  name: true,
  status: true,
  profile: {
    select: {
      legalName: true,
      registrationNumber: true,
      registrationCountry: true,
      legalAddress: true,
    },
  },
} as const;
export const checkoutOffer = {
  select: {
    sellerId: true,
    variantId: true,
    sellerLocation: { select: { seller: { select: sellerSelect } } },
  },
} as const;
export const checkoutCompany = {
  select: { country: true, name: true, nip: true, address: true },
} as const;

export function sellerForCheckout(
  offer: Prisma.SellerOfferGetPayload<typeof checkoutOffer> | null,
  company?: Prisma.OrganizationGetPayload<typeof checkoutCompany>,
): z.infer<typeof checkoutSeller> {
  if (offer) {
    const { status, profile } = offer.sellerLocation.seller;
    return status === 'verified' && profile ? profile : undefined;
  }
  // Direct salon sales can predate Market profiles. Use the same Polish company
  // details as the public legal texts, never a pickup address or a different seller.
  if (company?.country === 'PL' && company.address && company.nip && /^\d{10}$/.test(company.nip))
    return {
      legalName: company.name,
      registrationNumber: company.nip,
      registrationCountry: company.country,
      legalAddress: company.address,
    };
  return undefined;
}
