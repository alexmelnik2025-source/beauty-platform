import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../common/app-exception';
import type { ClientPushNotice } from '../client-push/client-push.service';
import { referralRewardPushText } from '../client-push/client-push.texts';
import { AuditService } from '../common/audit.service';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { instantToLocal } from '../scheduling/time';
import { bonusCurrencies } from './bonus-currency';
import { CODE_ALPHABET, REFERRAL_KEY, uuidV7, type ReferralRewardPayload } from './loyalty-ledger';

/**
 * "Refer a friend" (owner 26.12.2026, docs/mockups/2026-12-26-kod-drug.png). The salon switches
 * it on and sets two numbers. Every client with a card gets a personal code; a friend types it
 * into the promo code field of a first booking and gets the discount on the service; when that
 * visit is completed and paid, the client gets the reward as salon bonuses (LoyaltyLedger).
 */

type Db = Prisma.TransactionClient;

export const DEFAULT_REFERRAL = { friendPercent: 15, rewardGrosze: 2000 } as const;

export const updateReferralSchema = z.strictObject({
  /** 0 = never saved (GET returns version 0 with the defaults). */
  version: z.number().int().min(0),
  enabled: z.boolean(),
  friendPercent: z.number().int().min(1).max(100),
  rewardGrosze: z.number().int().min(1).max(10_000_000),
});
export type UpdateReferralInput = z.infer<typeof updateReferralSchema>;

export const referralSettingsSchema = responseSchema(
  'ReferralSettings',
  z.strictObject({
    version: z.number().int().describe('0 = never saved'),
    enabled: z.boolean().describe('The switch "clients invite friends"'),
    friendPercent: z.number().int().describe('The friend’s discount on the first visit’s service'),
    rewardGrosze: z
      .number()
      .int()
      .describe('Salon bonuses for the client who invited, in hundredths of the currency'),
    loyaltyEnabled: z
      .boolean()
      .describe('false: salon bonuses are off, so nothing works until they are switched on'),
    currency: z.string().describe('ISO 4217 of bonusesGivenGrosze: the first of `currencies`'),
    currencies: z
      .array(z.string())
      .optional()
      .describe('Of the branches: the reward is the same number of any of them'),
    friendsCame: z.number().int().describe('Paid visits booked with a client’s personal code'),
    bonusesGivenGrosze: z.number().int().describe('Rewards credited and not taken back'),
    bonusesGiven: z
      .array(z.strictObject({ currency: z.string(), amountGrosze: z.number().int() }))
      .optional()
      .describe('The same for every currency: they are never added up'),
  }),
);
export type ReferralSettingsResponse = z.infer<typeof referralSettingsSchema>;

export const clientReferralSchema = z.strictObject({
  code: z.string().describe('My personal code in this salon'),
  currencies: z
    .array(z.string())
    .optional()
    .describe('Of the salon’s branches: the reward is in that of the branch the friend visits'),
  friendPercent: z.number().int(),
  rewardGrosze: z.number().int(),
  friends: z
    .array(
      z.strictObject({
        firstName: z.string().nullable().describe('Only the first name; null = not known any more'),
        date: z.string().describe('The visit’s day in the salon’s time zone, YYYY-MM-DD'),
        status: z.enum(['waiting', 'rewarded']).describe('waiting = the visit is not paid yet'),
        rewardGrosze: z.number().int(),
        currency: z.string().optional().describe('ISO 4217 of the reward: of the friend’s branch'),
      }),
    )
    .describe('Who booked with my code, newest first, at most 50; cancelled visits are not here'),
});
export type ClientReferral = z.infer<typeof clientReferralSchema>;

/** Eight letters and digits that cannot be mixed up (no 0/O, 1/I/L), e.g. "ANNA7K2M". */
export function referralCodeText(): string {
  return [...randomBytes(8)].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]!).join('');
}

/** The salon's two numbers while both "Refer a friend" and its salon bonuses are switched on. */
export async function activeReferral(db: Db, organizationId: string) {
  const [settings, program] = await Promise.all([
    db.referralSettings.findUnique({ where: { organizationId } }),
    db.loyaltyProgram.findUnique({ where: { organizationId }, select: { enabled: true } }),
  ]);
  return settings?.enabled && program?.enabled
    ? { friendPercent: settings.friendPercent, rewardGrosze: settings.rewardGrosze }
    : null;
}

/** The client's code in this salon, made the first time it is asked for. */
export async function ensureReferralCode(db: Db, organizationId: string, customerId: string) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const mine = await db.referralCode.findUnique({ where: { customerId } });
    if (mine) return mine;
    const code = referralCodeText();
    // Never a promo code of the salon: the friend types both into the same field.
    if (await db.promoCode.count({ where: { code, location: { organizationId } } })) continue;
    if (await db.referralCodeAlias.count({ where: { code, referralCode: { organizationId } } }))
      continue;
    // Two openings of the card at once make one code; a code taken by another client is skipped.
    await db.$executeRaw`
      INSERT INTO referral_code (id, organization_id, customer_id, code)
      VALUES (${uuidV7()}::uuid, ${organizationId}::uuid, ${customerId}::uuid, ${code})
      ON CONFLICT DO NOTHING`;
  }
  throw new Error('No free referral code');
}

const firstName = (name: string): string | null => name.trim().split(/\s+/u)[0] || null;

/**
 * What the client sees of "Refer a friend" in one salon: the code and who booked with it. Of a
 * friend only the first name, the day of the visit and the reward: no surname, contact or service.
 */
export async function clientReferral(
  db: Db,
  organizationId: string,
  customerId: string,
  programId: string,
): Promise<ClientReferral | null> {
  const terms = await activeReferral(db, organizationId);
  if (!terms) return null;
  const mine = await ensureReferralCode(db, organizationId, customerId);
  const visits = await db.appointment.findMany({
    where: { referralCodeId: mine.id, status: { in: ['confirmed', 'completed'] } },
    orderBy: { startAt: 'desc' },
    take: 50,
    select: {
      id: true,
      status: true,
      startAt: true,
      paidAt: true,
      referralRewardGrosze: true,
      customer: { select: { name: true, anonymizedAt: true } },
      location: { select: { timezone: true, currency: true } },
    },
  });
  const rewards = await db.loyaltyTransaction.findMany({
    where: {
      account: { programId, customerId },
      dedupeKey: { startsWith: REFERRAL_KEY },
      reversedBy: null,
    },
    select: { dedupeKey: true, points: true, account: { select: { currency: true } } },
  });
  const credited = new Map(rewards.map((r) => [r.dedupeKey.split(':')[1]!, r]));
  const friends: ClientReferral['friends'] = [];
  for (const visit of visits) {
    const reward = credited.get(visit.id);
    // Paid without a reward (the bonuses were off that day): nothing is owed, nothing is shown.
    if (reward === undefined && visit.paidAt) continue;
    friends.push({
      firstName:
        visit.customer && !visit.customer.anonymizedAt ? firstName(visit.customer.name) : null,
      date: instantToLocal(visit.startAt.getTime(), visit.location.timezone).date,
      status: reward === undefined ? 'waiting' : 'rewarded',
      rewardGrosze: reward?.points ?? visit.referralRewardGrosze ?? terms.rewardGrosze,
      currency: reward?.account.currency ?? visit.location.currency,
    });
  }
  const currencies = await bonusCurrencies(db, organizationId);
  return { code: mine.code, ...terms, currencies, friends };
}

/**
 * The push of a queued reward (owner 26.12.2026): "your friend came, +20 zł", to the phones of the
 * client app signed in with the email of the card that got the bonuses. A service message about
 * the client's own balance, like the pushes about visits: no marketing consent is asked. Null =
 * nothing goes: the reward was taken back meanwhile, or the client was erased or has no email.
 */
export async function referralRewardPush(
  db: Pick<Db, 'loyaltyTransaction' | 'location'>,
  payload: ReferralRewardPayload,
): Promise<ClientPushNotice | null> {
  const [reward, location] = await Promise.all([
    db.loyaltyTransaction.findUnique({
      where: { id: payload.transactionId },
      select: {
        points: true,
        reversedBy: { select: { id: true } },
        account: {
          select: {
            currency: true,
            program: { select: { organizationId: true } },
            customer: { select: { email: true, locale: true, anonymizedAt: true } },
          },
        },
      },
    }),
    db.location.findUnique({
      where: { id: payload.locationId },
      select: { name: true },
    }),
  ]);
  const customer = reward?.account.customer;
  if (!reward || reward.reversedBy || !location) return null;
  if (!customer?.email || customer.anonymizedAt) return null;
  const { points } = reward;
  return {
    email: customer.email,
    type: 'referral_reward',
    organizationId: reward.account.program.organizationId,
    locale: customer.locale,
    text: (locale) =>
      referralRewardPushText(locale, {
        salonName: location.name,
        rewardGrosze: points,
        currency: reward.account.currency,
      }),
  };
}

const needsLoyalty = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'REFERRAL_NEEDS_LOYALTY',
    'Switch on salon bonuses first: the reward is paid in them',
  );

const changed = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'VERSION_CONFLICT',
    'The settings were changed by someone else. Reload and try again',
  );

@Injectable()
export class ReferralService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(m: MembershipContext): Promise<ReferralSettingsResponse> {
    const organizationId = m.organizationId;
    const [settings, program, currencies, friendsCame] = await Promise.all([
      this.prisma.referralSettings.findUnique({ where: { organizationId } }),
      this.prisma.loyaltyProgram.findUnique({ where: { organizationId } }),
      bonusCurrencies(this.prisma, organizationId),
      this.prisma.appointment.count({
        where: {
          location: { organizationId },
          referralRewardGrosze: { not: null },
          status: 'completed',
          paidAt: { not: null },
        },
      }),
    ]);
    const rewards = program
      ? await this.prisma.loyaltyTransaction.groupBy({
          by: ['accountId'],
          where: {
            account: { programId: program.id },
            type: 'earn',
            dedupeKey: { startsWith: REFERRAL_KEY },
            reversedBy: null,
          },
          _sum: { points: true },
        })
      : [];
    const accounts = await this.prisma.loyaltyAccount.findMany({
      where: { id: { in: rewards.map((r) => r.accountId) } },
      select: { id: true, currency: true },
    });
    const currencyOf = new Map(accounts.map((a) => [a.id, a.currency]));
    const given = new Map(currencies.map((currency) => [currency, 0]));
    for (const { accountId, _sum } of rewards) {
      const currency = currencyOf.get(accountId)!;
      given.set(currency, (given.get(currency) ?? 0) + (_sum.points ?? 0));
    }
    return {
      version: settings?.version ?? 0,
      enabled: settings?.enabled ?? false,
      friendPercent: settings?.friendPercent ?? DEFAULT_REFERRAL.friendPercent,
      rewardGrosze: settings?.rewardGrosze ?? DEFAULT_REFERRAL.rewardGrosze,
      loyaltyEnabled: program?.enabled ?? false,
      currency: currencies[0]!,
      currencies,
      friendsCame,
      bonusesGivenGrosze: given.get(currencies[0]!)!,
      bonusesGiven: [...given].map(([currency, amountGrosze]) => ({ currency, amountGrosze })),
    };
  }

  async update(
    m: MembershipContext,
    userId: string,
    input: UpdateReferralInput,
  ): Promise<ReferralSettingsResponse> {
    const organizationId = m.organizationId;
    const { version, ...settings } = input;
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.referralSettings.findUnique({ where: { organizationId } });
      if ((current?.version ?? 0) !== version) throw changed();
      if (settings.enabled) {
        const program = await tx.loyaltyProgram.findUnique({ where: { organizationId } });
        if (!program?.enabled) throw needsLoyalty();
      }
      if (current) {
        const result = await tx.referralSettings.updateMany({
          where: { id: current.id, version },
          data: { ...settings, version: { increment: 1 } },
        });
        if (result.count !== 1) throw changed();
      } else {
        await tx.referralSettings.create({ data: { organizationId, ...settings } }).catch(() => {
          throw changed();
        });
      }
      await this.audit.record(
        {
          organizationId,
          actorUserId: userId,
          action: 'referral.settings.updated',
          entityType: 'referral_settings',
          metadata: { ...settings },
        },
        tx,
      );
    });
    return this.get(m);
  }
}
