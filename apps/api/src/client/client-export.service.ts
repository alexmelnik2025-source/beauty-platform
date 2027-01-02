import { VisitPhotosService } from '../booking/visit-photos.service';
import {
  counterSaleRows,
  exportCounterSales,
  visitExporter,
  visitExportRows,
} from '../booking/visit-export';
import { basketOrder } from '../shop/market-basket';
import { exportOrder } from '../shop/order-export';
import { orderRows, owned } from '../shop/shipping.service';
import { readChoice } from './client-market';
import { Injectable } from '@nestjs/common';
import { banEnds, BookingBansService } from '../cancellation-guard/booking-bans.service';
import { RateLimiterService } from '../common/rate-limiter.service';
import { sameText } from '../common/same-text';
import { PrismaService } from '../prisma/prisma.service';
import { instantToLocal } from '../scheduling/time';
import type { ClientExportResponse, ClientExportSalon } from './client-export.responses';
import { dateString } from '../vouchers/vouchers.service';
import { toClientOrder } from '../vouchers/voucher-orders.service';
import { ClientVouchersService } from './client-vouchers.service';
import type { ClientAuth } from './client.service';

/** Held slots and expired holds are not visits: the client never confirmed them. */
const VISITS = ['confirmed', 'cancelled', 'completed', 'no_show'] as const;

/**
 * "Download my data" (task 40): GDPR right of access and portability (art. 15 and 20).
 * Everything kept about the client in every salon where they have a card with their confirmed
 * email — the card, consents, visits, loyalty. The salon's internal notes and tags and
 * who on the team did what are left out, as everywhere in the client app.
 */
@Injectable()
export class ClientExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiterService,
    private readonly vouchers: ClientVouchersService,
    private readonly bans: BookingBansService,
    private readonly photos: VisitPhotosService,
  ) {}

  async export(auth: ClientAuth, now = new Date()): Promise<ClientExportResponse> {
    // Each download reads the full history. Share the limit across the client's devices.
    this.limiter.hit(`client-export:${auth.personId}`, 5, 60_000);
    const person = await this.prisma.person.findUniqueOrThrow({
      where: { id: auth.personId },
      include: {
        market: true,
        favoriteStaff: {
          orderBy: { createdAt: 'asc' },
          select: {
            createdAt: true,
            staff: { select: { displayName: true, location: { select: { name: true } } } },
          },
        },
        searchAlerts: { orderBy: { createdAt: 'asc' } },
        invibWorks: {
          orderBy: { createdAt: 'asc' },
          include: {
            staff: { select: { displayName: true } },
            location: { select: { name: true } },
          },
        },
        basket: { include: { items: { orderBy: basketOrder }, pickups: true } },
      },
    });
    const market = readChoice(person.market);
    const customers = await this.prisma.customer.findMany({
      where: { email: auth.email, anonymizedAt: null },
      orderBy: { createdAt: 'asc' },
      include: {
        organization: {
          select: {
            name: true,
            locations: { select: { name: true }, orderBy: { createdAt: 'asc' }, take: 1 },
          },
        },
        consents: { orderBy: { createdAt: 'asc' } },
        counterSales: counterSaleRows,
        appointments: {
          where: { status: { in: [...VISITS] } },
          orderBy: { startAt: 'desc' },
          include: {
            ...visitExportRows(),
            location: {
              select: { organizationId: true, name: true, timezone: true, currency: true },
            },
            service: { select: { name: true } },
            staff: { select: { displayName: true } },
            review: { select: { rating: true, text: true, reply: true, createdAt: true } },
            productReservations: {
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              select: {
                name: true,
                quantity: true,
                unitPriceGrosze: true,
                status: true,
                createdAt: true,
              },
            },
          },
        },
        loyaltyAccounts: {
          orderBy: { createdAt: 'asc' },
          include: {
            transactions: {
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            },
            coupons: { orderBy: { createdAt: 'asc' } },
          },
        },
      },
    });

    // Task 617: the waiting list keeps the client by e-mail, favorites and sessions by person.
    const [waitlist, favorites, sessions, orders, vouchers, voucherOrders, bans] =
      await Promise.all([
        this.prisma.waitlistEntry.findMany({
          where: { email: sameText(auth.email) },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            location: {
              select: {
                name: true,
                organizationId: true,
                organization: { select: { name: true } },
              },
            },
            service: { select: { name: true } },
            staff: { select: { displayName: true } },
          },
        }),
        this.prisma.clientFavorite.findMany({
          where: { personId: auth.personId },
          orderBy: { createdAt: 'asc' },
          include: { location: { select: { name: true } } },
        }),
        this.prisma.clientSession.findMany({
          where: { personId: auth.personId, expiresAt: { gt: now } },
          orderBy: { createdAt: 'asc' },
        }),
        this.prisma.shopOrder.findMany({
          where: owned(auth.personId, auth.email),
          include: orderRows,
          orderBy: { createdAt: 'asc' },
        }),
        this.vouchers.list(auth),
        this.prisma.giftVoucherOrder.findMany({
          where: { personId: auth.personId },
          include: { location: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
        this.bans.ofClient(auth.email),
      ]);
    const salonOf = (organizationId: string) =>
      customers.find((c) => c.organizationId === organizationId);
    const waitlistBySalon = new Map<string, typeof waitlist>();
    for (const e of waitlist) {
      const key = salonOf(e.location.organizationId)?.id ?? `org:${e.location.organizationId}`;
      const entries = waitlistBySalon.get(key);
      if (entries) entries.push(e);
      else waitlistBySalon.set(key, [e]);
    }
    const exportWaitlist = (entries: typeof waitlist) =>
      entries.map((e) => ({
        salon: e.location.name,
        date: e.date.toISOString().slice(0, 10),
        service: e.service.name,
        staff: e.staff?.displayName ?? null,
        name: e.name,
        phone: e.phone,
        status: e.status,
        createdAt: e.createdAt.toISOString(),
      }));

    const details = await visitExporter(
      this.prisma,
      this.photos,
      customers.flatMap((c) => c.appointments),
    );
    const salons: ClientExportSalon[] = customers.map((c) => ({
      salon: c.organization.locations[0]?.name ?? c.organization.name,
      company: c.organization.name,
      client: {
        name: c.name,
        phone: c.phone,
        email: c.email,
        locale: c.locale,
        birthday: c.birthday,
        createdAt: c.createdAt.toISOString(),
        wishes: { mood: c.wishMood, drink: c.wishDrink, note: c.wishNote },
      },
      consents: c.consents.map((k) => ({
        type: k.type,
        version: k.version,
        granted: k.granted,
        ip: k.ip,
        at: k.createdAt.toISOString(),
      })),
      counterSales: exportCounterSales(c.counterSales, c.organizationId),
      visits: c.appointments
        .filter((a) => a.location.organizationId === c.organizationId)
        .map((a) => {
          const local = instantToLocal(a.startAt.getTime(), a.location.timezone);
          return {
            id: a.id,
            ...details(a, c),
            salon: a.location.name,
            date: local.date,
            time: local.time,
            timezone: a.location.timezone,
            start: a.startAt.toISOString(),
            durationMinutes: a.durationMinutes,
            service: a.service.name,
            staff: a.staff.displayName,
            status: a.status,
            source: a.source,
            priceGrosze: a.priceGrosze,
            discountGrosze: a.discountGrosze,
            currency: a.location.currency,
            paid: a.paidAt !== null,
            cancelledBy: a.cancelledBy,
            cancelReason: a.cancelReason,
            bookedAt: a.createdAt.toISOString(),
            wishes: { mood: a.wishMood, drink: a.wishDrink, note: a.wishNote },
            review: a.review
              ? {
                  rating: a.review.rating,
                  text: a.review.text,
                  reply: a.review.reply,
                  at: a.review.createdAt.toISOString(),
                }
              : null,
            products: a.productReservations.map((r) => ({
              name: r.name,
              quantity: r.quantity,
              unitPriceGrosze: r.unitPriceGrosze,
              status: r.status,
              reservedAt: r.createdAt.toISOString(),
            })),
          };
        }),
      loyalty: c.loyaltyAccounts.map((account) => ({
        // Kept in hundredths; the export shows whole units like the other client endpoints.
        currency: account.currency,
        balance: account.balance / 100,
        lifetimeEarned: account.lifetimeEarned / 100,
        history: account.transactions.map((t) => ({
          type: t.type,
          points: t.points / 100,
          balanceAfter: t.balanceAfter / 100,
          expiresAt: t.expiresAt?.toISOString() ?? null,
          at: t.createdAt.toISOString(),
        })),
        coupons: account.coupons.map((k) => ({
          code: k.code,
          name: k.name,
          status:
            k.status === 'active' && k.expiresAt && k.expiresAt <= now
              ? ('expired' as const)
              : k.status,
          expiresAt: k.expiresAt?.toISOString() ?? null,
          usedAt: k.usedAt?.toISOString() ?? null,
          createdAt: k.createdAt.toISOString(),
        })),
      })),
      waitlist: exportWaitlist(waitlistBySalon.get(c.id) ?? []),
    }));
    // Waiting-list entries in a salon where the client has no card yet (they never booked).
    for (const [key, entries] of waitlistBySalon) {
      if (!key.startsWith('org:')) continue;
      const first = entries[0]!;
      salons.push({
        salon: first.location.name,
        company: first.location.organization.name,
        client: null,
        consents: [],
        visits: [],
        counterSales: [],
        loyalty: [],
        waitlist: exportWaitlist(entries),
      });
    }

    return {
      exportedAt: now.toISOString(),
      ...(market && { market }),
      person: {
        email: person.email,
        locale: person.locale,
        birthday: person.birthday,
        createdAt: person.createdAt.toISOString(),
      },
      salons,
      vouchers: vouchers.items.map((v) => ({
        salon: v.salonName,
        code: v.code,
        amountGrosze: v.amountGrosze,
        balanceGrosze: v.balanceGrosze,
        currency: v.currency,
        validUntil: v.validUntil,
        soldDate: v.soldDate,
        status: v.status,
        gift: v.gift,
        payments: v.uses.map((u) => ({
          date: u.date,
          amountGrosze: u.amountGrosze,
          service: u.serviceName,
        })),
      })),
      voucherOrders: voucherOrders.map((o) => {
        const { salonName, number, status, amountGrosze, currency, gift } = toClientOrder(o);
        return {
          salon: salonName,
          number,
          name: o.buyerName,
          status,
          amountGrosze,
          currency,
          gift,
          orderedAt: o.createdAt.toISOString(),
        };
      }),
      favorites: favorites.map((f) => ({
        salon: f.location.name,
        since: f.createdAt.toISOString(),
      })),
      favoriteSpecialists: person.favoriteStaff.map((f) => ({
        specialist: f.staff.displayName,
        salon: f.staff.location.name,
        since: f.createdAt.toISOString(),
      })),
      invibWorks: person.invibWorks.map((w) => ({
        specialist: w.staff.displayName,
        salon: w.location.name,
        answer: w.consent,
        askedAt: w.askedAt?.toISOString() ?? null,
        answeredAt: w.answeredAt?.toISOString() ?? null,
      })),
      searchAlerts: person.searchAlerts.map((a) => ({
        q: (a.conditions as { q?: string }).q ?? null,
        date: dateString(a.date),
        status: a.status,
        createdAt: a.createdAt.toISOString(),
      })),
      basket: (person.basket?.items ?? []).map((item) => ({
        product: item.name,
        salon: item.salonName,
        quantity: item.quantity,
        priceGrosze: item.priceGrosze,
        currency: item.currency,
        addedAt: item.createdAt.toISOString(),
        pickupAt:
          person.basket?.pickups
            .find((p) => p.locationId === item.locationId)
            ?.pickupAt.toISOString() ?? null,
      })),
      orders: orders.map((o) => ({ orderId: o.clientOrderId ?? o.id, ...exportOrder(o) })),
      bookingBans: bans.map((b) => ({
        company: b.organization.name,
        rule: b.rule === 'phone_only' ? ('phone_only' as const) : ('approval' as const),
        since: dateString(b.since),
        until: dateString(banEnds(b.since)),
      })),
      sessions: sessions.map((k) => ({
        clientType: k.clientType,
        userAgent: k.userAgent,
        createdAt: k.createdAt.toISOString(),
        lastUsedAt: k.lastUsedAt.toISOString(),
        expiresAt: k.expiresAt.toISOString(),
      })),
    };
  }
}
