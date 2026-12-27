import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../common/app-exception';
import { Prisma, type Appointment, type Location } from '../generated/prisma/client';
import { visitPrice } from '../scheduling/happy-hours';
import { localToday } from '../scheduling/time';
import { linkVoucherToVisitClient } from '../vouchers/voucher-owner';
import { versionConflict } from './appointment-writer';

const amount = z.number().int().min(0).max(10_000_000);
export const checkoutSchema = z.strictObject({
  method: z.enum(['cash', 'card', 'blik', 'voucher', 'mixed']),
  cashGrosze: amount.default(0),
  voucherCode: z.string().trim().toUpperCase().max(32).optional(),
  serviceIds: z.array(z.uuid()).max(20).default([]),
  discountGrosze: amount.default(0),
  tipGrosze: amount,
  payTipNow: z.boolean().optional(),
  totalGrosze: z.number().int().nonnegative(),
});
type Visit = Appointment & { location: Location; staff: { displayName: string } };
type Tx = Prisma.TransactionClient;

export async function extraServices(tx: Tx, visit: Appointment, ids?: string[]) {
  const rows = await tx.staffService.findMany({
    where: {
      staffId: visit.staffId,
      service: { locationId: visit.locationId, active: true, ...(ids ? { id: { in: ids } } : {}) },
    },
    include: { service: true },
    orderBy: { service: { name: 'asc' } },
  });
  return rows.map(({ service, priceGrosze }) => ({
    id: service.id,
    name: service.name,
    priceGrosze: priceGrosze ?? service.priceGrosze,
  }));
}

export async function checkoutLines(tx: Tx, id: string) {
  const [sales, uses] = await Promise.all([
    tx.productSale.findMany({
      where: { appointmentId: id },
      select: { quantity: true, unitPriceGrosze: true },
    }),
    tx.giftVoucherUse.aggregate({
      where: { appointmentId: id, undoneAt: null },
      _sum: { amountGrosze: true },
    }),
  ]);
  return {
    productsGrosze: sales.reduce((s, p) => s + p.quantity * p.unitPriceGrosze, 0),
    voucherGrosze: uses._sum.amountGrosze ?? 0,
  };
}

async function movement(
  tx: Tx,
  visit: Visit,
  userId: string,
  amountGrosze: number,
  kind: 'in' | 'out',
) {
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  await tx.tillMovement.create({
    data: {
      locationId: visit.locationId,
      date: new Date(localToday(Date.now(), visit.location.timezone)),
      kind,
      amountGrosze,
      note: kind === 'out' ? 'Wypłata napiwku' : 'Zwrot napiwku',
      tipStaffId: visit.staffId,
      tipStaffName: visit.staff.displayName,
      tipAppointmentId: visit.id,
      createdByUserId: userId,
      createdByName: user.name,
    },
  });
}

const sumOf = (services: { priceGrosze: number }[]) =>
  services.reduce((sum, service) => sum + service.priceGrosze, 0);

/** The price before happy hours once the services added at checkout come off again. */
function listPriceWithout(visit: Visit, extrasGrosze: number) {
  if (visit.listPriceGrosze === null) return null;
  const listPriceGrosze = visit.listPriceGrosze - extrasGrosze;
  const booked = visitPrice(listPriceGrosze, visit.happyHourPercent).priceGrosze;
  // A visit paid before the added services were counted in this price keeps it as it is.
  return booked === visit.priceGrosze - extrasGrosze ? listPriceGrosze : visit.listPriceGrosze;
}

/** Called after the versioned payment update has locked the visit. Recompute the amount on the server. */
export async function checkout(
  tx: Tx,
  visit: Visit,
  input: z.infer<typeof checkoutSchema>,
  userId: string,
) {
  if (visit.promoCodeText && input.discountGrosze)
    throw new AppException(HttpStatus.CONFLICT, 'PROMO_NOT_COMBINABLE', 'One discount per visit');
  const services = await extraServices(tx, visit, input.serviceIds);
  if (services.length !== input.serviceIds.length) throw versionConflict();
  const extrasGrosze = sumOf(services);
  const priceGrosze = visit.priceGrosze + extrasGrosze;
  const discountGrosze = visit.discountGrosze + input.discountGrosze;
  const { productsGrosze, voucherGrosze } = await checkoutLines(tx, visit.id);
  const serviceDue = priceGrosze - discountGrosze - visit.bonusServiceGrosze - voucherGrosze;
  const due = serviceDue + productsGrosze;
  const { method, tipGrosze, cashGrosze } = input;
  if (serviceDue < 0 || due + tipGrosze !== input.totalGrosze || priceGrosze > 10_000_000)
    throw versionConflict();
  if (method === 'mixed' ? cashGrosze <= 0 || cashGrosze >= due : cashGrosze !== 0)
    throw versionConflict();
  const paymentMethod = method === 'mixed' ? 'card' : method === 'voucher' ? 'other' : method;
  const ask = tipGrosze > 0 && method !== 'cash';
  if (ask !== (input.payTipNow !== undefined)) throw versionConflict();
  if (method === 'voucher' && input.totalGrosze) {
    if (!input.voucherCode) throw versionConflict();
    // Waiting for another payment can cross midnight on the voucher's last day.
    const [voucher] = await tx.$queryRaw<{ id: string; balance: number }[]>`
      SELECT id, balance_grosze AS balance FROM gift_voucher
      WHERE location_id = ${visit.locationId}::uuid AND code = ${input.voucherCode}
      FOR UPDATE`;
    const today = new Date(localToday(Date.now(), visit.location.timezone));
    if (
      !voucher ||
      // A bill with products can exceed the Int column. Compare under the lock before decrementing.
      voucher.balance < input.totalGrosze ||
      !(
        await tx.giftVoucher.updateMany({
          where: {
            id: voucher.id,
            cancelledAt: null,
            OR: [{ validUntil: null }, { validUntil: { gte: today } }],
          },
          data: { balanceGrosze: { decrement: input.totalGrosze } },
        })
      ).count
    )
      throw new AppException(
        HttpStatus.CONFLICT,
        'VOUCHER_BALANCE',
        'Check voucher code, expiry and balance',
      );
    await tx.giftVoucherUse.create({
      data: {
        appointmentId: visit.id,
        voucherId: voucher.id,
        checkout: true,
        amountGrosze: input.totalGrosze,
        createdByUserId: userId,
      },
    });
    await linkVoucherToVisitClient(tx, voucher.id, visit.id);
  }
  if (input.payTipNow) await movement(tx, visit, userId, tipGrosze, 'out');
  const data = {
    priceGrosze,
    discountGrosze,
    checkoutServices: services,
    checkoutDiscountGrosze: input.discountGrosze,
    checkoutMethod: method,
    splitCashGrosze: cashGrosze,
    paymentMethod,
    tipGrosze,
    tipMethod: tipGrosze ? paymentMethod : null,
    tipPaidOut: !!input.payTipNow,
  } as const;
  // Happy hours cover only the booked service: added ones cost the same before and after them,
  // so what happy hours took off stays the difference between the two prices.
  const listPriceGrosze =
    visit.listPriceGrosze === null ? null : visit.listPriceGrosze + extrasGrosze;
  await tx.appointment.update({ where: { id: visit.id }, data: { ...data, listPriceGrosze } });
  return data;
}

export async function undoCheckout(tx: Tx, visit: Visit, userId: string) {
  if (!visit.checkoutMethod) return;
  if (visit.checkoutMethod === 'voucher') {
    const use = await tx.giftVoucherUse.findFirst({
      where: { appointmentId: visit.id, checkout: true, undoneAt: null },
    });
    if (use) {
      const changed = await tx.giftVoucherUse.updateMany({
        where: { id: use.id, undoneAt: null },
        data: { undoneAt: new Date(), undoneByUserId: userId },
      });
      if (changed.count)
        await tx.giftVoucher.update({
          where: { id: use.voucherId },
          data: { balanceGrosze: { increment: use.amountGrosze } },
        });
    }
  }
  if (visit.tipPaidOut) await movement(tx, visit, userId, visit.tipGrosze, 'in');
  const extrasGrosze = sumOf(visit.checkoutServices as { priceGrosze: number }[]);
  await tx.appointment.update({
    where: { id: visit.id },
    data: {
      priceGrosze: { decrement: extrasGrosze },
      listPriceGrosze: listPriceWithout(visit, extrasGrosze),
      discountGrosze: { decrement: visit.checkoutDiscountGrosze },
      checkoutServices: Prisma.DbNull,
      checkoutMethod: null,
      checkoutDiscountGrosze: 0,
      splitCashGrosze: 0,
      tipMethod: null,
      tipGrosze: 0,
      tipPaidOut: false,
    },
  });
}
