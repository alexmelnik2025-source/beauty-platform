import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../common/app-exception';
import { Prisma, type Appointment, type Location } from '../generated/prisma/client';
import { addsSalesTax, billTax, salesTaxHistory, sumTax } from '../reports/sales-tax';
import { visitPrice } from '../scheduling/happy-hours';
import { instantToLocal, localToday } from '../scheduling/time';
import { linkVoucherToVisitClient } from '../vouchers/voucher-owner';
import { versionConflict } from './appointment-writer';

const amount = z.number().int().min(0).max(10_000_000);
export const checkoutSchema = z
  .strictObject({
    method: z.enum(['cash', 'card', 'blik', 'voucher', 'mixed']),
    cashGrosze: amount.default(0),
    voucherCode: z.string().trim().toUpperCase().max(32).optional(),
    voucherGrosze: amount
      .min(1)
      .optional()
      .describe(
        'With method "voucher": what the screen said the voucher pays. Another balance meanwhile → 409 VOUCHER_BALANCE_CHANGED and nothing is taken',
      ),
    restMethod: z
      .enum(['cash', 'card', 'blik'])
      .optional()
      .describe(
        'How the client pays the rest (with the whole tip) when the voucher has too little',
      ),
    serviceIds: z.array(z.uuid()).max(20).default([]),
    discountGrosze: amount.default(0),
    tipGrosze: amount,
    payTipNow: z.boolean().optional(),
    totalGrosze: z
      .number()
      .int()
      .nonnegative()
      .describe(
        'Everything the client pays now, with the tip and, in the USA, the sales tax. Another sum on the server → 409 VERSION_CONFLICT and nothing is taken',
      ),
  })
  .refine((v) => v.voucherGrosze === undefined || v.method === 'voucher', {
    path: ['voucherGrosze'],
    message: 'Only for a voucher',
  })
  .refine(
    (v) => (v.restMethod !== undefined) === (v.voucherGrosze ?? v.totalGrosze) < v.totalGrosze,
    { path: ['restMethod'], message: 'Needed exactly when the voucher leaves something to pay' },
  );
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

/** The sales tax of a bill by the rates of the visit's own day; null outside the USA. */
export async function taxForBill(
  db: Tx,
  visit: Pick<Visit, 'startAt'> & { location: Pick<Location, 'id' | 'country' | 'timezone'> },
  bill: Parameters<typeof billTax>[1],
  productsGrosze: number,
) {
  const history = await salesTaxHistory(db, visit.location);
  if (!history) return null;
  const { date } = instantToLocal(visit.startAt.getTime(), visit.location.timezone);
  return billTax(history(date), bill, productsGrosze);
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

const voucherRefused = (code: string, message: string) =>
  new AppException(HttpStatus.CONFLICT, code, message);

/**
 * Takes the voucher's part of the bill. With `voucherGrosze` the screen has shown
 * the split: a voucher with too little pays the bill as far as it goes, never a part of the tip.
 * Without it (older apps) the voucher pays all or nothing.
 */
export async function takeVoucher(
  tx: Tx,
  location: Location,
  bill: { appointmentId: string } | { counterSaleId: string },
  {
    voucherCode,
    voucherGrosze,
    tipGrosze,
  }: Pick<z.infer<typeof checkoutSchema>, 'voucherCode' | 'voucherGrosze' | 'tipGrosze'>,
  due: number,
  userId: string,
): Promise<void> {
  const totalGrosze = due + tipGrosze;
  if (totalGrosze === 0 && voucherGrosze === undefined) return;
  if (!voucherCode) throw versionConflict();
  // Waiting for another payment can cross midnight on the voucher's last day.
  const [voucher] = await tx.$queryRaw<
    { id: string; balance: number; validUntil: Date | null; cancelled: boolean }[]
  >`
    SELECT id, balance_grosze AS balance, valid_until AS "validUntil",
      cancelled_at IS NOT NULL AS cancelled
    FROM gift_voucher
    WHERE location_id = ${location.id}::uuid AND code = ${voucherCode}
    FOR UPDATE`;
  const today = new Date(localToday(Date.now(), location.timezone));
  const expired = !!voucher?.validUntil && voucher.validUntil < today;
  // A bill with products can exceed the Int column. Compare under the lock before decrementing.
  const enough = !!voucher && voucher.balance >= totalGrosze;
  let amountGrosze = totalGrosze;
  if (voucherGrosze === undefined || !voucher) {
    if (!enough || expired || voucher.cancelled)
      throw voucherRefused('VOUCHER_BALANCE', 'Check voucher code, expiry and balance');
  } else {
    if (voucher.cancelled) throw voucherRefused('VOUCHER_CANCELLED', 'The voucher was cancelled');
    if (expired) throw voucherRefused('VOUCHER_EXPIRED', 'The voucher has expired');
    if (!enough) amountGrosze = Math.min(voucher.balance, due);
    if (voucherGrosze !== amountGrosze)
      throw voucherRefused(
        'VOUCHER_BALANCE_CHANGED',
        'The voucher has another balance than the one shown',
      );
  }
  await tx.giftVoucher.update({
    where: { id: voucher.id },
    data: { balanceGrosze: { decrement: amountGrosze } },
  });
  await tx.giftVoucherUse.create({
    data: {
      ...bill,
      voucherId: voucher.id,
      checkout: true,
      amountGrosze,
      createdByUserId: userId,
    },
  });
  if ('appointmentId' in bill) await linkVoucherToVisitClient(tx, voucher.id, bill.appointmentId);
}

/**
 * USA: a bill can become smaller than what gift vouchers have already paid for it, for example when
 * the owner lowers the sales tax. What is too much goes back, from the last payment first: that one
 * is undone and written again with the smaller sum, so the history of the voucher shows both.
 * The caller holds the row of the visit.
 */
export async function returnExcess(
  tx: Tx,
  appointmentId: string,
  excessGrosze: number,
  userId: string,
): Promise<void> {
  const uses = await tx.giftVoucherUse.findMany({
    where: { appointmentId, undoneAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  let left = excessGrosze;
  for (const { id, voucherId, amountGrosze, note, createdByUserId, createdAt, checkout } of uses) {
    if (left <= 0) break;
    const back = Math.min(left, amountGrosze);
    left -= back;
    await tx.giftVoucherUse.update({
      where: { id },
      data: { undoneAt: new Date(), undoneByUserId: userId },
    });
    if (amountGrosze > back)
      await tx.giftVoucherUse.create({
        data: {
          appointmentId,
          voucherId,
          amountGrosze: amountGrosze - back,
          note,
          checkout,
          createdByUserId,
          createdAt,
        },
      });
    await tx.giftVoucher.update({
      where: { id: voucherId },
      data: { balanceGrosze: { increment: back } },
    });
  }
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
  const serviceDue = priceGrosze - discountGrosze - visit.bonusServiceGrosze;
  const tax = await taxForBill(
    tx,
    visit,
    {
      priceGrosze,
      discountGrosze,
      bonusServiceGrosze: visit.bonusServiceGrosze,
      bonusProductGrosze: 0,
    },
    productsGrosze,
  );
  // A voucher used before pays for the products of the visit too, and for the sales tax.
  const left = serviceDue + productsGrosze + sumTax(tax) - voucherGrosze;
  const voucherReturnedGrosze = addsSalesTax(visit.location) ? Math.max(0, -left) : 0;
  const due = left + voucherReturnedGrosze;
  const { tipGrosze, cashGrosze } = input;
  // The voucher's part is a voucher payment of its own; the visit keeps how the rest was paid.
  const method = input.restMethod ?? input.method;
  if (
    serviceDue < 0 ||
    due < 0 ||
    due + tipGrosze !== input.totalGrosze ||
    priceGrosze > 10_000_000
  )
    throw versionConflict();
  if (method === 'mixed' ? cashGrosze <= 0 || cashGrosze >= due : cashGrosze !== 0)
    throw versionConflict();
  const paymentMethod = method === 'mixed' ? 'card' : method === 'voucher' ? 'other' : method;
  const ask = tipGrosze > 0 && method !== 'cash';
  if (ask !== (input.payTipNow !== undefined)) throw versionConflict();
  if (voucherReturnedGrosze) await returnExcess(tx, visit.id, voucherReturnedGrosze, userId);
  if (input.method === 'voucher')
    await takeVoucher(tx, visit.location, { appointmentId: visit.id }, input, due, userId);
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
    ...tax,
  } as const;
  // Happy hours cover only the booked service: added ones cost the same before and after them,
  // so what happy hours took off stays the difference between the two prices.
  const listPriceGrosze =
    visit.listPriceGrosze === null ? null : visit.listPriceGrosze + extrasGrosze;
  await tx.appointment.update({ where: { id: visit.id }, data: { ...data, listPriceGrosze } });
  return { settled: data, returned: voucherReturnedGrosze };
}

export async function undoCheckout(tx: Tx, visit: Visit, userId: string) {
  if (!visit.checkoutMethod) return;
  // The voucher paid all of it, or a part next to another method.
  const use = await tx.giftVoucherUse.findFirst({
    where: { appointmentId: visit.id, checkout: true, undoneAt: null },
  });
  if (use) {
    const changed = await tx.giftVoucherUse.updateMany({
      where: { id: use.id, undoneAt: null },
      data: { undoneAt: new Date(), undoneByUserId: userId },
    });
    if (changed.count) {
      const returned = await tx.giftVoucher.updateMany({
        where: { id: use.voucherId, cancelledAt: null },
        data: { balanceGrosze: { increment: use.amountGrosze } },
      });
      // The client could not use it there, and the till has already given back what was left.
      if (!returned.count) throw voucherRefused('VOUCHER_CANCELLED', 'The voucher was cancelled');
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
