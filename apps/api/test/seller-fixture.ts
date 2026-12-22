import type { TestContext } from './helpers';

export const submission = {
  version: 1,
  sellerType: 'salon',
  legalName: 'Example Studio',
  registrationNumber: '12345',
  registrationCountry: 'PL',
  legalAddress: 'Polna 5, 00-001 Warszawa',
  taxStatus: 'exempt',
  vatId: null,
  representative: 'Anna Nowak',
  contactEmail: 'seller@example.com',
  contactPhone: '+48 500 123 456',
  returnAddress: 'Polna 7, 00-001 Warszawa',
  returnCountry: 'PL',
  agreementVersion: '1',
  acceptAgreement: true,
} as const;

// Catalogue scenarios start with a reviewed seller, independently of the product flags.
export async function verifiedSeller(
  { prisma }: TestContext,
  locationId: string,
  acceptedBy: string,
) {
  const { organizationId, country, name } = await prisma.location.findUniqueOrThrow({
    where: { id: locationId },
  });
  const { version, acceptAgreement: _accepted, ...profile } = submission;
  return prisma.seller.create({
    data: {
      name,
      organizationId,
      version: version + 1,
      status: 'verified',
      profile: { create: { ...profile, acceptedBy, acceptedAt: new Date() } },
      countries: { create: { countryCode: country } },
      locations: { create: { locationId } },
    },
  });
}
