import { Injectable } from '@nestjs/common';
import { notFound } from '../common/app-exception';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { instantToLocal, localToday } from '../scheduling/time';
import { dateString, statusOf } from '../vouchers/vouchers.service';
import type {
  AddClientVoucherInput,
  ClientVoucher,
  ClientVoucherAddedResponse,
  ClientVoucherListResponse,
} from './client-vouchers.responses';
import type { ClientAuth } from './client.service';

const include = {
  location: { select: { name: true, currency: true, timezone: true } },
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

function toClient(v: Loaded, email: string): ClientVoucher {
  const { timezone } = v.location;
  return {
    id: v.id,
    salonName: v.location.name,
    code: v.code,
    amountGrosze: v.amountGrosze,
    balanceGrosze: v.balanceGrosze,
    currency: v.location.currency,
    validUntil: v.validUntil ? dateString(v.validUntil) : null,
    status: statusOf(v, localToday(Date.now(), timezone)),
    soldDate: instantToLocal(v.createdAt.getTime(), timezone).date,
    uses: v.uses.map((u) => {
      const customer = u.appointment?.customer;
      const mine = customer?.email === email && !customer.anonymizedAt;
      return {
        id: u.id,
        date: instantToLocal(u.createdAt.getTime(), timezone).date,
        amountGrosze: u.amountGrosze,
        serviceName: mine ? u.appointment!.service.name : null,
      };
    }),
  };
}

/** "Wallet" → "Vouchers": the gift vouchers in the signed-in client's account. */
@Injectable()
export class ClientVouchersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: ClientAuth): Promise<ClientVoucherListResponse> {
    const rows = await this.prisma.giftVoucher.findMany({
      where: { personId: auth.personId },
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const items = rows.map((v) => toClient(v, auth.email));
    items.sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'));
    return { items };
  }

  /**
   * Puts a voucher into the account by its code. The first account keeps it; for any other one
   * the answer is the same 404 as for an unknown code, so nothing is said about the owner.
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
    // One statement: of two accounts adding it at the same moment only the first gets it.
    await this.prisma.giftVoucher.updateMany({
      where: { id, personId: null },
      data: { personId: auth.personId },
    });
    const voucher = await this.prisma.giftVoucher.findFirst({
      where: { id, personId: auth.personId },
      include,
    });
    if (!voucher) throw notFound('Gift voucher');
    return { voucher: toClient(voucher, auth.email), chooseSalon: [] };
  }
}
