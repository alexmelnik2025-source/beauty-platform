import { Prisma } from '../generated/prisma/client';

// All status changes lock shared locations in the same order before changing the seller.
// A separate statement then sees the last committed decision for any other seller there.
export async function setMarketVerification(
  tx: Prisma.TransactionClient,
  sellerId: string,
  verified: boolean,
) {
  const links = Prisma.sql`
    SELECT sl.seller_id, l.country
    FROM seller_location sl JOIN location l ON l.id = sl.location_id
    WHERE sl.seller_id = ${sellerId}::uuid
    ORDER BY l.country, l.id
    FOR NO KEY UPDATE OF l FOR SHARE OF sl`;
  if (verified) {
    await tx.$executeRaw`
      INSERT INTO seller_country (seller_id, country_code)
      ${links}
      ON CONFLICT (seller_id, country_code) DO NOTHING`;
  } else {
    await tx.$queryRaw(links);
  }

  await tx.$executeRaw`
    UPDATE location l SET market_verified = ${verified}
    FROM seller_location sl
    WHERE sl.location_id = l.id AND sl.seller_id = ${sellerId}::uuid
      AND l.market_verified <> ${verified}
      AND (${verified} OR NOT EXISTS (
        SELECT 1 FROM seller_location other JOIN seller s ON s.id = other.seller_id
        WHERE other.location_id = l.id AND s.id <> sl.seller_id AND s.status = 'verified'
      ))`;
}
