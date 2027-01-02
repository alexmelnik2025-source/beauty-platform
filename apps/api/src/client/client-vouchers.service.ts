import { Injectable } from '@nestjs/common';
import { notFound } from '../common/app-exception';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { instantToLocal, localToday } from '../scheduling/time';
import { toClientOrder } from '../vouchers/voucher-orders.service';
import { neverExpires } from '../vouchers/us-gift-cards';
import { dateString, statusOf } from '../vouchers/vouchers.service';
import type {
  AddClientVoucherInput,
  ClientVoucher,
  ClientVoucherAddedResponse,
  ClientVoucherListResponse,
} from './client-vouchers.responses';
import type { ClientAuth } from './client.service';

const include = {
  location: { select: { name: true, currency: true, timezone: true, country: true } },
  order: true,
  uses: {
    where: { undoneAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: {
      appointment: {
        select: {
          customer: { select: { email: true, anonymizedAt: true } },
          service: { select: { name: true } },
        },
      },
    },
  },
} satisfies Prisma.GiftVoucherInclude;

type Loaded = Prisma.GiftVoucherGetPayload<{ include: typeof include }>;

function toClient(v: Loaded, { email, personId }: ClientAuth): ClientVoucher {
  const { timezone } = v.location;
  const { order } = v;
  const bought = order?.personId === personId;
  const status = statusOf(v, localToday(Date.now(), timezone));
  return {
    id: v.id,
    salonName: v.location.name,
    code: v.code,
    amountGrosze: v.amountGrosze,
    balanceGrosze: v.balanceGrosze,
    currency: v.location.currency,
    validUntil: v.validUntil ? dateString(v.validUntil) : null,
    ...(neverExpires(v.location) && { neverExpires: true as const }),
    status,
    soldDate: instantToLocal(v.createdAt.getTime(), timezone).date,
    orderId: bought ? order.id : null,
    gift: order?.giftTo
      ? { to: order.giftTo, message: order.giftMessage, from: order.giftFrom }
      : null,
    canGive: bought && order.gift && !order.claimedAt && status === 'active',
    uses: v.uses.map((u) => {
      const customer = u.appointment?.customer;
      const mine = customer?.email === email && !customer.anonymizedAt;
      return {
        id: u.id,
        date: instantToLocal(u.createdAt.getTime(), timezone).date,
        amountGrosze: u.amountGrosze,
        serviceName: mine ? u.appointment!.service.name : null,
        ...(u.cashOut && { cashOut: true as const }),
      };
    }),
  };
}

/** "Wallet" → "Vouchers": the gift vouchers in the signed-in client's account. */
@Injectable()
export class ClientVouchersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: ClientAuth): Promise<ClientVoucherListResponse> {
    const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    // Orders first: one paid in between is then in both lists for a moment, never in neither.
    const orders = await this.prisma.giftVoucherOrder.findMany({
      where: { personId: auth.personId, status: 'waiting', expiresAt: { gt: new Date() } },
      include: { location: true },
      orderBy,
    });
    const rows = await this.prisma.giftVoucher.findMany({
      where: { personId: auth.personId },
      include,
      orderBy,
    });
    const items = rows.map((v) => toClient(v, auth));
    items.sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'));
    const made = new Set(items.map((v) => v.orderId));
    return { items, orders: orders.filter((o) => !made.has(o.id)).map(toClientOrder) };
  }

  /**
   * Puts a voucher into the account by its code. The first account keeps it; for any other one
   * the answer is the same 404 as for an unknown code, so nothing is said about the owner. The one
   * exception is a voucher bought in the app as a gift: it moves from the buyer to the first other
   * account that adds it, once.
   */
  async add(auth: ClientAuth, input: AddClientVoucherInput): Promise<ClientVoucherAddedResponse> {
    const { code, locationId } = input;
    const found = await this.prisma.giftVoucher.findMany({
      where: { code, ...(locationId ? { locationId } : {}) },
      select: { id: true, locationId: true, location: { select: { name: true } } },
      orderBy: [{ location: { name: 'asc' } }, { id: 'asc' }],
    });
    if (found.length > 1) {
      return {
        voucher: null,
        chooseSalon: found.map((v) => ({ locationId: v.locationId, name: v.location.name })),
      };
    }
    const id = found[0]?.id;
    if (!id) throw notFound('Gift voucher');
    await this.prisma.$transaction(async (tx) => {
      // The order's row is held, so of two people adding the same gift only the first gets it.
      const [order] = await tx.$queryRaw<{ id: string; personId: string | null }[]>`
        SELECT id, person_id AS "personId" FROM gift_voucher_order
        WHERE voucher_id = ${id}::uuid AND gift AND claimed_at IS NULL FOR UPDATE`;
      const given = order && order.personId !== auth.personId ? order : null;
      // One statement: of two accounts adding it at the same moment only the first gets it.
      const { count } = await tx.giftVoucher.updateMany({
        where: {
          id,
          OR: [{ personId: null }, ...(given?.personId ? [{ personId: given.personId }] : [])],
        },
        data: { personId: auth.personId },
      });
      if (count && given) {
        await tx.giftVoucherOrder.update({
          where: { id: given.id },
          data: { claimedAt: new Date() },
        });
      }
    });
    const voucher = await this.prisma.giftVoucher.findFirst({
      where: { id, personId: auth.personId },
      include,
    });
    if (!voucher) throw notFound('Gift voucher');
    return { voucher: toClient(voucher, auth), chooseSalon: [] };
  }
}
