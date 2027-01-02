import { asPosted, corrections, originalBill } from './payment-corrections';
import { HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { responseSchema } from '../common/openapi';
import { isWriteConflict, serializable } from '../common/serializable';
import type { PrismaService } from '../prisma/prisma.service';
import type { MembershipContext } from '../common/request-context';
import type { Location, Prisma } from '../generated/prisma/client';
import { localDateSchema } from '../scheduling/scheduling.schemas';
import { addDays, instantToLocal, localToday, zonedToInstant } from '../scheduling/time';
import { settlesShifts, staffSettles } from './settlement-mode';
import { counterSales } from './counter-sales';
import { deliveredOrders } from './shop-orders';
import { salesTaxHistory, sumTax, visitTax } from './sales-tax';
import { visitTender } from './visit-tender';

export const finishSchema = z.strictObject({
  date: localDateSchema,
  staffId: z.uuid(),
  snapshot: z.string().length(64),
});
export type Finish = z.infer<typeof finishSchema>;

const amount = z.number().int();
const shiftSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  clients: amount,
  totalGrosze: amount,
  cashGrosze: amount,
  cardGrosze: amount,
  tipsOutGrosze: amount,
  missing: amount,
  settled: z.boolean(),
  canUnlock: z.boolean().optional(),
  snapshot: z.string(),
  visits: z.array(
    z.strictObject({
      id: z.string(),
      version: amount,
      time: z.string(),
      customer: z.string(),
      completed: z.boolean(),
      paid: z.boolean(),
      marked: z.boolean(),
      ended: z
        .boolean()
        .optional()
        .describe('The time of a visit nobody has marked as "came" yet is over'),
      noteLocked: z
        .boolean()
        .optional()
        .describe('Only an owner or a manager may still change the note about this payment'),
      method: z.string().nullable(),
      amountGrosze: amount,
      dueGrosze: amount,
      bonusGrosze: amount,
      voucherGrosze: amount,
      taxGrosze: amount
        .optional()
        .describe(
          'Sales tax of the bill (USA), on top of amountGrosze; of an unpaid visit what it will be. The part left to pay is in dueGrosze. Left out when there is none',
        ),
      tipGrosze: amount,
      tipPaidOut: z.boolean(),
    }),
  ),
});
export const settlementSchema = responseSchema(
  'DaySettlement',
  z.strictObject({
    date: z.string(),
    controlled: z.boolean().describe('The day is settled shift by shift'),
    countCash: z.boolean().optional().describe('The till is counted after the shifts'),
    scope: z.enum(['own', 'location']),
    servicesGrosze: amount,
    productsGrosze: amount,
    salesTaxGrosze: amount
      .optional()
      .describe(
        'Sales tax (USA) received with servicesGrosze and productsGrosze, not in them; left out when there was none',
      ),
    tipsGrosze: amount.optional().describe('Tips the clients left; not a part of the revenue'),
    notes: z
      .array(
        z.strictObject({
          visitId: z.string(),
          staffId: z.string(),
          time: z.string(),
          customer: z.string(),
          amountGrosze: amount,
          note: z.string(),
        }),
      )
      .optional()
      .describe('What the staff noted about the payments of the day; outside the snapshots'),
    staff: z.array(shiftSchema),
  }),
);
export type DaySettlement = z.infer<typeof settlementSchema>;
type Shift = DaySettlement['staff'][number];

export const settlementConflict = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'SETTLEMENT_PENDING',
    'Review the day and finish all outstanding visits and shifts',
  );

export async function readDay(
  db: Prisma.TransactionClient,
  location: Location,
  date: string,
  ownUserId?: string,
): Promise<DaySettlement> {
  return (await readShifts(db, location, date, ownUserId)).day;
}

// Keep scheduling metadata outside the financial snapshot: old confirmations remain valid.
export async function readShifts(
  db: Prisma.TransactionClient,
  location: Pick<Location, 'id' | 'country' | 'timezone' | 'settlementMode' | 'countCash'>,
  date: string,
  ownUserId?: string,
) {
  const ends = new Map<string, { end: number; userId: string | null }>();
  const { id: locationId, timezone, countCash } = location;
  // Counting the till opens the shifts to management, never to the specialists.
  const controlled = ownUserId ? staffSettles(location) : settlesShifts(location);
  const now = Date.now();
  const ended = new Set<string>();
  const noteLocked = new Set<string>();
  const notes: NonNullable<DaySettlement['notes']> = [];
  let tipsGrosze = 0;
  const period = {
    gte: new Date(zonedToInstant(date, 0, timezone)),
    lt: new Date(zonedToInstant(addDays(date, 1), 0, timezone)),
  };
  const day = {
    locationId,
    date: new Date(date),
    ...(ownUserId ? { staff: { userId: ownUserId } } : {}),
  };
  const ownStaff =
    controlled && ownUserId
      ? await db.staffMember.findMany({
          where: { locationId, userId: ownUserId },
          select: { id: true },
        })
      : null;
  const taxes = await salesTaxHistory(db, location);
  const [visits, movements, shifts] = await Promise.all([
    db.appointment.findMany({
      where: {
        locationId,
        ...(ownUserId ? { staff: { userId: ownUserId } } : {}),
        OR: [
          { status: controlled ? { in: ['confirmed', 'completed'] } : 'completed' },
          { paymentCorrections: { some: {} } },
        ],
        startAt: period,
      },
      select: {
        id: true,
        version: true,
        _count: { select: { events: { where: { type: 'visit_note' } } } },
        paymentCorrections: originalBill,
        paymentNote: true,
        autoCompletedAt: true,
        endAt: true,
        staff: { select: { id: true, displayName: true, userId: true } },
        customerId: true,
        customer: { select: { name: true } },
        status: true,
        startAt: true,
        priceGrosze: true,
        discountGrosze: true,
        paidAt: true,
        paymentMethod: true,
        checkoutMethod: true,
        splitCashGrosze: true,
        reservedBonusGrosze: true,
        bonusServiceGrosze: true,
        bonusProductGrosze: true,
        serviceTaxGrosze: true,
        productTaxGrosze: true,
        serviceTaxRate: true,
        productTaxRate: true,
        tipGrosze: true,
        tipPaidOut: true,
        voucherUses: { where: { undoneAt: null }, select: { amountGrosze: true, checkout: true } },
        productSales: { select: { quantity: true, unitPriceGrosze: true } },
      },
      orderBy: [{ staff: { displayName: 'asc' } }, { startAt: 'asc' }, { id: 'asc' }],
    }),
    controlled
      ? db.tillMovement.findMany({
          where: {
            removedAt: null,
            locationId,
            date: day.date,
            tipAppointmentId: { not: null },
            tipStaffId: { not: null },
            ...(ownStaff ? { tipStaffId: { in: ownStaff.map((s) => s.id) } } : {}),
          },
          select: { tipStaffId: true, tipStaffName: true, amountGrosze: true, kind: true },
        })
      : [],
    controlled ? db.shiftSettlement.findMany({ where: day }) : [],
  ]);
  const staff = new Map<string, Shift>();
  const noteEdits = new Map(visits.map((v) => [v.id, v._count.events]));
  const customers = new Map<string, Set<string>>();
  function person(id: string, name: string) {
    let row = staff.get(id);
    if (!row) {
      row = {
        id,
        name,
        clients: 0,
        totalGrosze: 0,
        cashGrosze: 0,
        cardGrosze: 0,
        tipsOutGrosze: 0,
        missing: 0,
        settled: false,
        snapshot: '',
        visits: [],
      };
      staff.set(id, row);
      customers.set(id, new Set());
    }
    return row;
  }
  let servicesGrosze = 0,
    productsGrosze = 0,
    salesTaxGrosze = 0;
  for (const v of visits.map(asPosted)) {
    const row = person(v.staff.id, v.staff.displayName);
    const products = v.productSales.reduce((sum, p) => sum + p.quantity * p.unitPriceGrosze, 0);
    const tax = visitTax(taxes, date, v, products);
    const tender = visitTender({ ...v, ...tax });
    const due = tender.received + tender.taxTender;
    const completed = v.status === 'completed';
    const paid = !!v.paidAt;
    const method = v.checkoutMethod ?? v.paymentMethod;
    const marked = completed && ((paid && !!method) || due === 0);
    const { time } = instantToLocal(v.startAt.getTime(), timezone);
    if (completed) {
      tipsGrosze += v.tipGrosze;
      if (v.paymentNote)
        notes.push({
          visitId: v.id,
          staffId: row.id,
          time,
          customer: v.customer?.name ?? '',
          amountGrosze: tender.service + tender.products,
          note: v.paymentNote,
        });
      // The same rule as for the payment itself, see assertCorrection.
      if (ownUserId && paid && v.autoCompletedAt) noteLocked.add(v.id);
    }
    row.clients = customers.get(row.id)!.add(v.customerId ?? v.id).size;
    // A booking estimate is never a payment or a cash movement.
    row.totalGrosze += tender.service + (paid ? tender.products : 0);
    if (!controlled) continue;
    if (!marked) row.missing++;
    if (marked) {
      const cash = v.paymentMethod === 'cash' ? due : v.splitCashGrosze;
      row.cashGrosze += cash;
      if (v.paymentMethod === 'card' || v.paymentMethod === 'blik') row.cardGrosze += due - cash;
      servicesGrosze += tender.received - tender.productTender;
      productsGrosze += tender.productTender;
      salesTaxGrosze += tender.taxTender;
    }
    ends.set(row.id, {
      end: Math.max(ends.get(row.id)?.end ?? -Infinity, +v.endAt),
      userId: v.staff.userId,
    });
    if (!completed && +v.endAt <= now) ended.add(v.id);
    row.visits.push({
      id: v.id,
      // Each note edit increments the visit version but must not reopen a settled shift.
      version: v.version - v._count.events,
      time,
      customer: v.customer?.name ?? '',
      completed,
      paid,
      marked,
      method,
      amountGrosze: tender.service + tender.products,
      dueGrosze: due,
      bonusGrosze: tender.bonus + v.reservedBonusGrosze,
      voucherGrosze: tender.voucher + tender.taxVoucher,
      // Only when there is some: a shift confirmed before keeps its snapshot.
      ...(sumTax(tax) ? { taxGrosze: sumTax(tax) } : {}),
      tipGrosze: v.tipGrosze,
      tipPaidOut: v.tipPaidOut,
    });
  }
  // Payouts and reversals belong to the day cash actually moved, even for an older visit.
  for (const mv of movements) {
    const row = person(mv.tipStaffId!, mv.tipStaffName ?? '');
    row.tipsOutGrosze += mv.kind === 'out' ? mv.amountGrosze : -mv.amountGrosze;
  }
  const confirmed = new Map(shifts.map((shift) => [shift.staffId, shift.snapshot]));
  for (const row of staff.values()) {
    if (!controlled) continue;
    if (!row.visits.length && !row.tipsOutGrosze) {
      staff.delete(row.id);
      continue;
    }
    // A refund, an extra product or a late arrival invalidates an earlier confirmation.

    row.snapshot = createHash('sha256').update(JSON.stringify(row)).digest('hex');
    row.settled = !row.missing && confirmed.get(row.id) === row.snapshot;
    // Neither the clock nor the notes may be a part of the snapshot.
    for (const v of row.visits) {
      v.version += noteEdits.get(v.id)!;
      if (ended.has(v.id)) v.ended = true;
      if (noteLocked.has(v.id)) v.noteLocked = true;
    }
  }
  // The fiscal report of the day has the shop orders and counter sales too. They belong to no shift.
  if (controlled && !ownUserId) {
    const orders = await deliveredOrders(db, locationId, period);
    const counter = await counterSales(db, locationId, period);
    productsGrosze += orders.productsGrosze + counter.totalGrosze;
    salesTaxGrosze += orders.taxGrosze + counter.taxGrosze;
    for (const change of await corrections(db, locationId, period)) {
      servicesGrosze += change.received - change.productTender;
      productsGrosze += change.productTender;
      salesTaxGrosze += change.taxTender;
    }
  }
  const result: DaySettlement = {
    date,
    scope: ownUserId ? 'own' : 'location',
    controlled,
    countCash,
    servicesGrosze,
    productsGrosze,
    ...(salesTaxGrosze ? { salesTaxGrosze } : {}),
    tipsGrosze,
    notes,
    staff: [...staff.values()],
  };
  const settledAt = new Map(shifts.map((shift) => [shift.staffId, shift.settledAt]));
  return { day: result, ends, settledAt };
}

export async function finishShift(
  db: Prisma.TransactionClient,
  location: Location,
  m: MembershipContext,
  userId: string,
  input: Finish,
) {
  if (m.role === 'staff' && !m.permissions.changeOwnAppointments) throw forbidden();
  if (!(m.role === 'staff' ? staffSettles(location) : settlesShifts(location))) throw forbidden();
  if (input.date > localToday(Date.now(), location.timezone)) throw settlementConflict();
  const day = await readDay(db, location, input.date, m.role === 'staff' ? userId : undefined);
  const row = day.staff.find((s) => s.id === input.staffId);
  if (!row) throw notFound('Shift');
  if (row.missing || row.snapshot !== input.snapshot) throw settlementConflict();
  if (!row.settled) {
    const key = { locationId: location.id, date: new Date(input.date), staffId: row.id };
    const data = { settledAt: new Date(), settledByUserId: userId, snapshot: row.snapshot };
    await db.shiftSettlement.upsert({
      where: { locationId_date_staffId: key },
      create: { ...key, ...data },
      update: data,
    });
    row.settled = true;
  }
  return day;
}

/**
 * An owner or a manager who marks or corrects a visit settles it for the specialist: once nobody
 * of that day is left to mark, the shift is finished too. A specialist finishes their own shift.
 */
export async function finishMarkedShift(
  prisma: PrismaService,
  m: MembershipContext,
  userId: string,
  visit: { locationId: string; staffId: string; startAt: Date },
) {
  if (m.role === 'staff') return;
  const location = await prisma.location.findUniqueOrThrow({ where: { id: visit.locationId } });
  if (!settlesShifts(location)) return;
  const { date } = instantToLocal(visit.startAt.getTime(), location.timezone);
  try {
    await serializable(prisma, async (tx) => {
      const day = await readDay(tx, location, date);
      const row = day.staff.find((s) => s.id === visit.staffId);
      if (row && !row.missing && !row.settled)
        await finishShift(tx, location, m, userId, {
          date,
          staffId: row.id,
          snapshot: row.snapshot,
        });
    });
  } catch (error) {
    // The payment is saved. Someone is changing the same day: the shift stays to be confirmed.
    if (!isWriteConflict(error) && !(error instanceof AppException)) throw error;
  }
}
