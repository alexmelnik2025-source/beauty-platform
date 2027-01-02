import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException, notFound } from '../common/app-exception';
import { retryDeadlock } from '../common/serializable';
import { AuditService } from '../common/audit.service';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import type { Customer, CustomerGuardRule, Prisma } from '../generated/prisma/client';
import { LoyaltyLedger } from '../loyalty/loyalty-ledger';
import { PrismaService } from '../prisma/prisma.service';
import { lockCustomerPhone } from './customers.service';

export const confirmMerge = z.strictObject({
  sourceId: z.uuid(),
  targetId: z.uuid(),
  sourceVersion: z.int().positive(),
  targetVersion: z.int().positive(),
  phone: z.string().min(1),
  email: z.string().min(1),
});
const summary = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
  note: z.string().nullable(),
  visits: z.int(),
  vouchers: z.int(),
  bonuses: z.array(z.strictObject({ currency: z.string(), balance: z.int() })),
});
export const mergePreview = responseSchema(
  'CustomerMergePreview',
  z.strictObject({
    pairs: z.array(z.strictObject({ keep: summary, move: summary, confirmation: confirmMerge })),
  }),
);
export const mergeResult = responseSchema('CustomerMergeResult', z.strictObject({ id: z.uuid() }));
export type Confirmation = z.infer<typeof confirmMerge>;

const changed = () =>
  new AppException(HttpStatus.CONFLICT, 'VERSION_CONFLICT', 'Review the customer cards again');
const severity: Record<CustomerGuardRule, number> = {
  trusted: 0,
  salon: 1,
  prepay: 2,
  approval: 3,
  phone_only: 4,
};

function visible(m: MembershipContext): Prisma.CustomerWhereInput {
  // A merge moves all visits. A manager must be able to see both cards and the visits being moved.
  const here = { locationId: { in: m.locationIds } };
  return {
    organizationId: m.organizationId,
    anonymizedAt: null,
    ...(m.role === 'owner'
      ? {}
      : {
          appointments: { some: here, every: here },
          counterSales: { every: here },
          guardReleases: { every: here },
        }),
  };
}

function confirmation(move: Customer, keep: Customer): Confirmation {
  return {
    sourceId: move.id,
    targetId: keep.id,
    sourceVersion: move.version,
    targetVersion: keep.version,
    phone: move.phone,
    email: keep.email!,
  };
}

@Injectable()
export class CustomerMergeService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: LoyaltyLedger,
    private readonly audit: AuditService,
  ) {}

  async preview(m: MembershipContext, id: string): Promise<z.infer<typeof mergePreview>> {
    const where = visible(m);
    const card = await this.db.customer.findFirst({ where: { ...where, id } });
    if (!card) throw notFound('Customer');
    if (!card.phone) return { pairs: [] };
    const matches = await this.db.customer.findMany({
      where: {
        ...where,
        id: { not: id },
        phone: card.phone,
        email: card.email ? null : { not: null },
      },
      orderBy: { id: 'asc' },
    });
    if (!matches.length) return { pairs: [] };
    const current = await this.summary(m, card);
    const pairs = await Promise.all(
      matches.map(async (other) => {
        const second = await this.summary(m, other);
        return card.email
          ? { keep: current, move: second, confirmation: confirmation(other, card) }
          : { keep: second, move: current, confirmation: confirmation(card, other) };
      }),
    );
    return { pairs };
  }

  private async summary(m: MembershipContext, card: Customer) {
    const customerId = card.id;
    const [visits, bonuses, vouchers] = await Promise.all([
      this.db.appointment.count({ where: { customerId } }),
      this.db.loyaltyAccount.findMany({
        where: { customerId },
        select: { currency: true, balance: true },
        orderBy: { currency: 'asc' },
      }),
      // Wallet vouchers belong to Person, never to a phone or the free-text recipient.
      this.db.giftVoucher.count({
        where: {
          location: {
            organizationId: m.organizationId,
            ...(m.role === 'owner' ? {} : { id: { in: m.locationIds } }),
          },
          OR: [
            { uses: { some: { appointment: { customerId }, undoneAt: null } } },
            ...(card.email ? [{ person: { email: card.email } }] : []),
          ],
        },
      }),
    ]);
    return {
      id: customerId,
      name: card.name,
      email: card.email,
      note: card.note,
      visits,
      bonuses,
      vouchers,
    };
  }

  async merge(m: MembershipContext, userId: string, id: string, input: Confirmation) {
    // A card erased meanwhile is a change, a card out of reach is not there.
    const own = await this.db.customer.findFirst({
      where: { ...visible(m), anonymizedAt: undefined, id },
      select: { id: true },
    });
    if (!own) throw notFound('Customer');
    const { sourceId, targetId, phone, email, sourceVersion, targetVersion } = input;
    if (sourceId === targetId || (id !== sourceId && id !== targetId)) throw changed();
    return retryDeadlock(this.db, async (tx) => {
      await lockCustomerPhone(tx, m.organizationId, phone);
      // Like erasure, lock visits before cards. A first payment already holds
      // the visit when opening a wallet needs a key-share lock on the customer.
      await tx.$executeRaw`SELECT a.id FROM appointment a JOIN location l ON l.id=a.location_id
        WHERE l.organization_id=${m.organizationId}::uuid
          AND a.customer_id IN (${sourceId}::uuid,${targetId}::uuid)
        ORDER BY a.id FOR NO KEY UPDATE OF a`;
      // FOR UPDATE also excludes new FK references until the source has been retired.
      await tx.$queryRaw`SELECT id FROM customer WHERE organization_id=${m.organizationId}::uuid
        AND id IN (${sourceId}::uuid,${targetId}::uuid) ORDER BY id FOR UPDATE`;
      const cards = await tx.customer.findMany({
        where: { ...visible(m), id: { in: [sourceId, targetId] }, phone },
      });
      const move = cards.find(
        (c) => c.id === sourceId && c.email === null && c.version === sourceVersion,
      );
      const keep = cards.find(
        (c) => c.id === targetId && c.email === email && c.version === targetVersion,
      );
      if (!move || !keep) throw changed();

      // Payment locks the visit before its wallet. Bump the version so a stale
      // payment cannot use the previous owner after waiting on the same row.
      await tx.appointment.updateMany({
        where: { customerId: sourceId },
        data: { customerId: targetId, version: { increment: 1 } },
      });
      await this.ledger.mergeAccounts(tx, sourceId, targetId, userId);
      await this.moveConsents(tx, sourceId, targetId);
      await tx.counterSale.updateMany({
        where: { customerId: sourceId },
        data: { customerId: targetId },
      });
      await tx.resultPhoto.updateMany({
        where: { customerId: sourceId },
        data: { customerId: targetId },
      });
      await tx.customerView.updateMany({
        where: { customerId: sourceId },
        data: { customerId: targetId },
      });
      await tx.cancellationGuardRelease.updateMany({
        where: { customerId: sourceId },
        data: { customerId: targetId },
      });
      await tx.recommendation.updateMany({
        where: { customerId: sourceId },
        data: { customerId: targetId },
      });
      await this.moveReferralCode(tx, sourceId, targetId);
      await tx.customer.update({
        where: { id: targetId },
        data: {
          version: { increment: 1 },
          note: [keep.note, move.note].filter(Boolean).join('\n') || null,
          tags: [...new Set([...keep.tags, ...move.tags])].slice(0, 10),
          guardRule:
            severity[move.guardRule] > severity[keep.guardRule] ? move.guardRule : keep.guardRule,
          birthday: keep.birthday ?? move.birthday,
          wishMood: keep.wishMood ?? move.wishMood,
          wishNote: keep.wishNote ?? move.wishNote,
          ...(!keep.wishDrinkId && !keep.wishDrink && !keep.wishDrinkName
            ? {
                wishDrink: move.wishDrink,
                wishDrinkName: move.wishDrinkName,
                wishDrinkId: move.wishDrinkId,
              }
            : {}),
        },
      });
      await tx.customer.delete({ where: { id: sourceId } });
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId: userId,
          action: 'customer.merged',
          entityType: 'customer',
          entityId: targetId,
          metadata: { sourceId },
        },
        tx,
      );
      return { id: targetId };
    });
  }

  private async moveReferralCode(tx: Prisma.TransactionClient, sourceId: string, targetId: string) {
    await tx.$executeRaw`SELECT id FROM referral_code WHERE customer_id IN (${sourceId}::uuid,${targetId}::uuid) ORDER BY id FOR UPDATE`;
    const source = await tx.referralCode.findUnique({ where: { customerId: sourceId } });
    if (!source) return;
    const target = await tx.referralCode.findUnique({ where: { customerId: targetId } });
    if (!target) {
      await tx.referralCode.update({ where: { id: source.id }, data: { customerId: targetId } });
      return;
    }
    // Preserve the code, its original identity and all referred visits. The
    // old primary row will cascade only after its children have moved.
    const data = { referralCodeId: target.id };
    await tx.appointment.updateMany({ where: { referralCodeId: source.id }, data });
    await tx.referralCodeAlias.updateMany({ where: { referralCodeId: source.id }, data });
    await tx.referralCodeAlias.create({
      data: { ...data, id: source.id, code: source.code, createdAt: source.createdAt },
    });
  }

  private async moveConsents(tx: Prisma.TransactionClient, sourceId: string, targetId: string) {
    const latest = (customerId: string) =>
      tx.consentRecord.findFirst({
        where: { customerId, type: 'marketing' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    const before = await latest(targetId);
    await tx.consentRecord.updateMany({
      where: { customerId: sourceId },
      data: { customerId: targetId },
    });
    const after = await latest(targetId);
    if (!before?.granted && after?.granted) {
      await tx.consentRecord.create({
        data: {
          customerId: targetId,
          type: 'marketing',
          granted: false,
          version: 'card-merge',
          createdAt: new Date(Math.max(Date.now(), after.createdAt.getTime() + 1)),
        },
      });
    }
  }
}
