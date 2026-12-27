import { createOrgWithLocation, LEGAL_TEXTS, type SignedInUser, type TestContext } from './helpers';
import { verifiedSeller } from './seller-fixture';

export type Auth = { Authorization: string };
export type Salon = {
  orgId: string;
  locationId: string;
  slug: string;
  sellerId: string;
  staffId: string;
  owner: SignedInUser;
};
export type Offer = { id: string; marketOfferId: string };

export async function clientLogin(ctx: TestContext, email: string): Promise<Auth> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: 'Bearer ' + res.body.token };
}

/** A verified seller's salon in Warsaw, open every day from 9 to 16, with pickup only. */
export async function openSalon(
  ctx: TestContext,
  owner: SignedInUser,
  name: string,
): Promise<Salon> {
  const db = ctx.prisma;
  const salon = await createOrgWithLocation(ctx, owner, name);
  const { locationId } = salon;
  await db.location.update({
    where: { id: locationId },
    data: { ...LEGAL_TEXTS, onlineBookingEnabled: true, shopFulfillment: ['pickup_at_salon'] },
  });
  const seller = await verifiedSeller(ctx, locationId, owner.userId);
  const service = await db.service.create({
    data: { locationId, name: 'Cut', priceGrosze: 9000, durationMinutes: 30 },
  });
  const staff = await db.staffMember.create({
    data: {
      locationId,
      displayName: 'Kasia',
      services: { create: { serviceId: service.id } },
      workingHours: {
        create: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          startMinute: 540,
          endMinute: 960,
        })),
      },
    },
  });
  return { ...salon, sellerId: seller.id, staffId: staff.id, owner };
}

/** A tool published in the salon's shop and in the Market, five pieces. */
export async function createOffer(
  ctx: TestContext,
  salon: Salon,
  name: string,
  priceGrosze: number,
  extra: object = {},
) {
  const card = await ctx.prisma.catalogProduct.create({ data: { name, category: 'tools' } });
  const { body } = await ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/locations/${salon.locationId}/products`)
    .set(salon.owner.auth)
    .send({
      name,
      catalogProductId: card.id,
      priceGrosze,
      stockQuantity: 5,
      inSalonShop: true,
      inMarketplace: true,
      ...extra,
    })
    .expect(201);
  return ctx.prisma.product.findUniqueOrThrow({ where: { id: body.id } });
}

export async function pickupSlots(ctx: TestContext, { slug }: Salon): Promise<string[]> {
  const { body } = await ctx.http().get(`/v1/public/locations/${slug}/shop/pickups`).expect(200);
  return body.days.flatMap((d: { slots: { pickupAt: string }[] }) =>
    d.slots.map((s) => s.pickupAt),
  );
}
