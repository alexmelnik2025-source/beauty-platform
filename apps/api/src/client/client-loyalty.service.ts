import { bookable, bookingStops } from '../common/platform-access';
import { Injectable } from '@nestjs/common';
import { bonusBranch, bonusCurrencies, shownAccounts } from '../loyalty/bonus-currency';
import type { LoyaltyCoupon, LoyaltyReward } from '../generated/prisma/client';
import { availableBalance } from '../loyalty/loyalty-expiry.service';
import { LoyaltyLedger, nextExpiry } from '../loyalty/loyalty-ledger';
import { tierStatus } from '../loyalty/loyalty-tiers';
import { clientReferral } from '../loyalty/referral';
import { instantToLocal } from '../scheduling/time';
import { PrismaService } from '../prisma/prisma.service';
import type { ClientLoyaltyCard, ClientLoyaltyResponse } from './client-loyalty.responses';
import type { ClientAuth } from './client.service';

const COUPON_LIMIT = 20;
const HISTORY_LIMIT = 30;

/**
 * "My bonuses" (task 10c): the client's progress in every salon where they have a card
 * with their confirmed email. Read only: rewards are taken at the salon (10b) or when
 * booking (10d).
 */
@Injectable()
export class ClientLoyaltyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LoyaltyLedger,
  ) {}

  async list(auth: ClientAuth): Promise<ClientLoyaltyResponse> {
    const now = new Date();
    const customers = await this.prisma.customer.findMany({
      where: { email: auth.email },
      select: { id: true, organizationId: true },
    });
    if (customers.length === 0) return { items: [] };
    const customerByOrg = new Map(customers.map((c) => [c.organizationId, c.id]));

    const programs = await this.prisma.loyaltyProgram.findMany({
      where: { organizationId: { in: [...customerByOrg.keys()] } },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            // The client knows the salon by its place, not the company's legal name (T9).
            locations: {
              select: {
                name: true,
                slug: true,
                onlineBookingEnabled: true,
                brandColor: true,
                timezone: true,
                currency: true,
                platformAccess: bookingStops,
              },
              orderBy: { createdAt: 'asc' },
              take: 20,
            },
          },
        },
        rewards: { where: { archivedAt: null }, orderBy: [{ cost: 'asc' }, { sortOrder: 'asc' }] },
        tiers: true,
        earnRules: { select: { points: true } },
        bonusRules: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        accounts: {
          where: { customerId: { in: customers.map((c) => c.id) } },
          include: {
            coupons: {
              where: { status: { not: 'cancelled' } },
              orderBy: { createdAt: 'desc' },
              take: 100,
            },
            transactions: {
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: HISTORY_LIMIT,
              include: {
                appointment: {
                  select: { id: true, customerId: true, service: { select: { name: true } } },
                },
              },
            },
          },
        },
      },
    });

    // Names of services the rewards and coupons mention, in one query.
    const serviceIds = new Set<string>();
    const collect = (r: Pick<LoyaltyReward, 'freeServiceId' | 'serviceIds'>): void => {
      if (r.freeServiceId) serviceIds.add(r.freeServiceId);
      for (const id of r.serviceIds) serviceIds.add(id);
    };
    for (const p of programs) {
      p.rewards.forEach(collect);
      p.accounts.forEach((a) => a.coupons.forEach(collect));
    }
    // Specialists the bonus rules name (shown to clients like on the booking page).
    const staffIds = [...new Set(programs.flatMap((p) => p.bonusRules.flatMap((r) => r.staffIds)))];
    const staff = staffIds.length
      ? await this.prisma.staffMember.findMany({
          where: { id: { in: staffIds }, active: true },
          select: { id: true, displayName: true },
        })
      : [];
    const staffName = new Map(staff.map((s) => [s.id, s.displayName]));
    const services = await this.prisma.service.findMany({
      where: { id: { in: [...serviceIds] } },
      select: { id: true, name: true },
    });
    const serviceName = new Map(services.map((s) => [s.id, s.name]));
    const names = (ids: string[]): string[] =>
      ids.map((id) => serviceName.get(id)).filter((n): n is string => n !== undefined);

    // The visits that hold some of the bonuses: a settled or cancelled one holds nothing.
    const holding = await this.prisma.appointment.findMany({
      where: {
        customerId: { in: customers.map((c) => c.id) },
        reservedBonusGrosze: { gt: 0 },
        status: { in: ['confirmed', 'completed'] },
      },
      orderBy: { startAt: 'asc' },
      select: {
        id: true,
        customerId: true,
        startAt: true,
        reservedBonusGrosze: true,
        service: { select: { name: true } },
        location: { select: { currency: true, timezone: true } },
      },
    });

    const items: ClientLoyaltyCard[] = [];
    for (const p of programs) {
      // The account of this salon's card for the person (an organization has one card per email).
      const customerId = customerByOrg.get(p.organizationId);
      const own = p.accounts.filter((a) => a.customerId === customerId);
      const coupons = own
        .flatMap((a) => a.coupons)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((c) => toCoupon(c, now, names, serviceName))
        .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'))
        .slice(0, COUPON_LIMIT);
      // Keep the salon visible while it holds the client's money or an active coupon.
      if (!p.enabled && !own.some((a) => a.balance) && !coupons.some((c) => c.status === 'active'))
        continue;

      const currencies = await bonusCurrencies(this.prisma, p.organizationId);
      // Before the first bonus: the currency of the branch the client goes to.
      const last =
        currencies.length > 1 && customerId
          ? await this.prisma.appointment.findFirst({
              where: { customerId, status: { in: ['confirmed', 'completed'] } },
              orderBy: { startAt: 'desc' },
              select: { location: { select: { currency: true } } },
            })
          : null;
      const shown = shownAccounts(own, last ? [last.location.currency, ...currencies] : currencies);
      const available = await Promise.all(
        shown.map(({ account }) => availableBalance(this.prisma, this.ledger, account, now)),
      );
      const zone = (currency: string) =>
        bonusBranch(p.organization.locations, currency)?.timezone ?? 'Europe/Warsaw';
      const expiring = await Promise.all(
        shown.map(({ currency, account }) =>
          account
            ? nextExpiry(
                this.prisma,
                account.id,
                account.balance - account.reservedGrosze,
                now,
                zone(currency),
              )
            : null,
        ),
      );
      const accounts = shown.map(({ currency, account }, i) => ({
        currency,
        balance: available[i]! / 100,
        lifetimeEarned: (account?.lifetimeEarned ?? 0) / 100,
        missing: p.enabled ? Math.max(0, p.minimumBalanceGrosze - available[i]!) / 100 : 0,
        reserved: (account?.reservedGrosze ?? 0) / 100,
        reservedFor: account?.reservedGrosze
          ? holding
              .filter((v) => v.customerId === customerId && v.location.currency === currency)
              .map((v) => ({
                appointmentId: v.id,
                amount: v.reservedBonusGrosze / 100,
                date: instantToLocal(v.startAt.getTime(), v.location.timezone).date,
                serviceName: v.service.name,
              }))
          : [],
        expiring: expiring[i] ? { amount: expiring[i].grosze / 100, date: expiring[i].date } : null,
        history: (account?.transactions ?? []).map((t) => ({
          id: t.id,
          type: t.type,
          points: t.points / 100,
          balanceAfter: t.balanceAfter / 100,
          serviceName: t.appointment?.service.name ?? null,
          // A friend's visit (the reward for the code) is not this client's to open.
          appointmentId: t.appointment?.customerId === customerId ? t.appointment!.id : null,
          expiresAt: t.expiresAt?.toISOString() ?? null,
          createdAt: t.createdAt.toISOString(),
        })),
      }));
      const main = accounts[0]!;
      const balance = available[0]!;
      const rewards = p.rewards.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        discountPercent: r.discountPercent,
        freeServiceName: r.freeServiceId ? (serviceName.get(r.freeServiceId) ?? null) : null,
        serviceNames: names(r.serviceIds),
        cost: r.cost / 100,
        missing: Math.max(0, r.cost - balance) / 100,
        couponValidityDays: r.couponValidityDays,
      }));
      const upcoming = rewards.find((r) => r.missing > 0);
      const online = p.organization.locations.find(bookable);
      const shownAs = online ?? p.organization.locations[0];
      const tier =
        p.enabled && customerId ? await tierStatus(this.prisma, p, customerId, now) : null;
      items.push({
        organization: { id: p.organization.id, name: shownAs?.name ?? p.organization.name },
        bookingSlug: online?.slug ?? null,
        brandColor: shownAs?.brandColor ?? null,
        currency: main.currency,
        enabled: p.enabled,
        mode: p.mode,
        balance: main.balance,
        tier,
        tiers:
          p.enabled && tier
            ? [...p.tiers]
                .sort((a, b) => a.threshold - b.threshold)
                .map(({ name, threshold, discountPercent, bonusTenths }) => ({
                  name,
                  threshold,
                  discountPercent,
                  bonusTenths,
                }))
            : [],
        lifetimeEarned: main.lifetimeEarned,
        // The same rules as when a visit is paid (bonusAllocation).
        spending: p.enabled
          ? {
              percent: p.spendServices || p.spendProducts ? p.spendPercent : 0,
              minimumBalance: p.minimumBalanceGrosze / 100,
              missing: main.missing,
              partly:
                !p.spendServices ||
                !p.spendProducts ||
                p.spendServiceIds.length > 0 ||
                p.spendProductIds.length > 0,
            }
          : null,
        earning: {
          cashbackPercent: p.cashbackPercent,
          cashbackVaries: p.earnRules.some((r) => r.points !== p.cashbackPercent),
          validityMonths: p.validityMonths,
          stampsPerVisit: p.stampsPerVisit,
          pointsPerUnit: p.pointsPerUnit,
          spendUnitGrosze: p.spendUnitGrosze,
          minSpendGrosze: p.minSpendGrosze,
          pointsValidityDays: p.pointsValidityDays,
        },
        next: upcoming
          ? {
              rewardId: upcoming.id,
              missing: upcoming.missing,
              visits:
                p.mode === 'stamps' && p.stampsPerVisit > 0
                  ? Math.ceil(upcoming.missing / p.stampsPerVisit)
                  : null,
            }
          : null,
        rewards,
        coupons,
        bonuses: p.enabled
          ? p.bonusRules
              .map((r) => ({
                name: r.name,
                staffNames: r.staffIds
                  .map((id) => staffName.get(id))
                  .filter((n): n is string => n !== undefined),
                weekdays: [...r.weekdays].sort((a, b) => a - b),
                multiplier: r.multiplier,
                extraPoints: r.extraPoints,
                withinDays: r.withinDays,
              }))
              // A rule only for specialists who left says nothing to the client.
              .filter((b, i) => p.bonusRules[i]!.staffIds.length === 0 || b.staffNames.length > 0)
          : [],
        referral: customerId
          ? await clientReferral(this.prisma, p.organizationId, customerId, p.id)
          : null,
        history: main.history,
        accounts,
      });
    }
    // Salons where something is collected or waiting come first.
    const weight = (c: ClientLoyaltyCard): number =>
      c.coupons.some((x) => x.status === 'active') || c.accounts?.some((a) => a.balance > 0)
        ? 0
        : 1;
    items.sort(
      (a, b) =>
        weight(a) - weight(b) || a.organization.name.localeCompare(b.organization.name, 'pl'),
    );
    return { items };
  }
}

function toCoupon(
  c: LoyaltyCoupon,
  now: Date,
  names: (ids: string[]) => string[],
  serviceName: Map<string, string>,
): ClientLoyaltyCard['coupons'][number] {
  const expired = c.status === 'active' && c.expiresAt !== null && c.expiresAt <= now;
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    kind: c.kind,
    discountPercent: c.discountPercent,
    freeServiceName: c.freeServiceId ? (serviceName.get(c.freeServiceId) ?? null) : null,
    serviceNames: names(c.serviceIds),
    status: expired ? 'expired' : c.status === 'used' ? 'used' : 'active',
    expiresAt: c.expiresAt?.toISOString() ?? null,
    usedAt: c.usedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
  };
}
