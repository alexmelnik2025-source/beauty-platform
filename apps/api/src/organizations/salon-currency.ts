import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { Location, Prisma } from '../generated/prisma/client';

/**
 * Amounts are kept as bare numbers in the salon's currency, so 50 zł would silently become 50 €.
 * True when the salon has any amount of its own: a visit, a price, a sale, a voucher, the till.
 * Bonuses belong to the whole company: they count unless another salon of it keeps the currency.
 */
async function hasAmounts(tx: Prisma.TransactionClient, location: Location): Promise<boolean> {
  const { id, organizationId, currency } = location;
  const [found] = await tx.$queryRaw<{ amounts: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM appointment WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM service WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM product WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM product_sale WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM counter_sale WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM shop_order WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM gift_voucher WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM gift_voucher_order WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM gift_voucher_settings WHERE location_id = ${id}::uuid AND enabled)
      OR EXISTS (SELECT 1 FROM promo_code WHERE location_id = ${id}::uuid AND amount_grosze IS NOT NULL)
      OR EXISTS (SELECT 1 FROM till_close WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM till_movement WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM till_card_count WHERE location_id = ${id}::uuid)
      OR EXISTS (
        SELECT 1 FROM staff_monthly_goal g JOIN staff_member s ON s.id = g.staff_id
        WHERE s.location_id = ${id}::uuid AND g.amount_grosze IS NOT NULL)
      OR (
        NOT EXISTS (
          SELECT 1 FROM location WHERE organization_id = ${organizationId}::uuid
            AND id <> ${id}::uuid AND currency = ${currency})
        AND (
          EXISTS (
            SELECT 1 FROM loyalty_program WHERE organization_id = ${organizationId}::uuid AND enabled)
          OR EXISTS (
            SELECT 1 FROM loyalty_account a JOIN loyalty_program p ON p.id = a.program_id
            WHERE p.organization_id = ${organizationId}::uuid
              AND (a.balance <> 0 OR a.reserved_grosze <> 0 OR a.lifetime_earned <> 0))
        )
      ) AS amounts`;
  return found!.amounts;
}

/**
 * A move to a country with another currency is only for a salon without amounts. With the same
 * currency (Lithuania → Latvia) the prices stay as they are and the products move along.
 */
export async function moveSalon(
  tx: Prisma.TransactionClient,
  before: Location,
  to: { country: string; currency: string },
): Promise<void> {
  if (to.currency !== before.currency) {
    // A price being added right now refers to the salon: wait for it, and keep new ones waiting.
    await tx.$queryRaw`SELECT id FROM location WHERE id = ${before.id}::uuid FOR UPDATE`;
    if (await hasAmounts(tx, before))
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CURRENCY_LOCKED',
        `The salon already has amounts in ${before.currency}: choose a country with the same currency`,
        [{ path: 'country', message: `The salon already has amounts in ${before.currency}` }],
      );
  }
  if (to.country !== before.country)
    await tx.product.updateMany({
      where: { locationId: before.id, country: before.country, currency: to.currency },
      data: { country: to.country },
    });
}
