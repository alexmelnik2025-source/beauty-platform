import { VisitPhotosService } from './visit-photos.service';
import {
  counterSaleRows,
  exportCounterSales,
  exportedCounterSales,
  visitExporter,
  visitExportFields,
  visitExportRows,
} from './visit-export';
import { forgetBasketPart } from '../shop/market-basket';
import { exportedOrder, exportOrder } from '../shop/order-export';
import { companyOrderRows, forgetOrders } from '../shop/market-orders';
import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { BookingBansService } from '../cancellation-guard/booking-bans.service';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import { sameText } from '../common/same-text';
import { appointmentStatusSchema, localeSchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { VOUCHER_ORDER_STATUSES } from '../vouchers/voucher-orders.schemas';
import { unlinkVouchers } from '../vouchers/voucher-owner';
import { customerAnonymized } from './customers.service';

/** What an erased client is called everywhere (calendar, history, reports). */
export const ANONYMIZED_NAME = '—';
/** Task 616: waiting-list entries keep a non-null e-mail column; this value matches no inbox. */
export const ANONYMIZED_EMAIL = 'anonymized@invalid';

export const anonymizeCustomerSchema = z.object({ version: z.number().int().positive() }).strict();
export type AnonymizeCustomerInput = z.infer<typeof anonymizeCustomerSchema>;

/** Task 21: everything the salon keeps about one client, for a GDPR access request. */
export const customerExportSchema = responseSchema(
  'CustomerExport',
  z.strictObject({
    exportedAt: z.string(),
    salon: z.strictObject({ name: z.string() }),
    client: z.strictObject({
      id: z.string(),
      name: z.string(),
      phone: z.string(),
      email: z.string().nullable(),
      language: localeSchema,
      birthday: z.string().nullable().describe('"MM-DD", no year (task 240)'),
      createdAt: z.string(),
    }),
    consents: z.array(
      z.strictObject({
        type: z.string(),
        version: z.string(),
        granted: z.boolean(),
        at: z.string(),
      }),
    ),
    counterSales: exportedCounterSales,
    visits: z.array(
      z.strictObject({
        ...visitExportFields,
        start: z.string(),
        place: z.string(),
        service: z.string(),
        specialist: z.string(),
        status: appointmentStatusSchema,
        priceGrosze: z.number().int(),
        discountGrosze: z.number().int(),
        currency: z.string(),
        paid: z.boolean(),
        cancelReason: z.string().nullable(),
      }),
    ),
    loyalty: z.array(
      z.strictObject({
        currency: z.string().optional(),
        balance: z.number().int(),
        history: z.array(
          z.strictObject({
            type: z.string(),
            points: z.number().int(),
            at: z.string(),
          }),
        ),
        coupons: z.array(
          z.strictObject({
            code: z.string(),
            name: z.string(),
            status: z.string(),
            expiresAt: z.string().nullable(),
          }),
        ),
      }),
    ),
    vouchers: z
      .array(
        z.strictObject({
          place: z.string(),
          code: z.string(),
          amountGrosze: z.number().int(),
          balanceGrosze: z.number().int(),
          currency: z.string(),
          validUntil: z.string().nullable(),
          payments: z
            .array(z.strictObject({ at: z.string(), amountGrosze: z.number().int() }))
            .describe('Without the undone ones, oldest first'),
        }),
      )
      .describe('Gift vouchers of this company in the client’s account in the app'),
    voucherOrders: z
      .array(
        z.strictObject({
          place: z.string(),
          number: z.number().int(),
          name: z.string(),
          status: z.enum(VOUCHER_ORDER_STATUSES),
          amountGrosze: z.number().int(),
          currency: z.string(),
          gift: z.boolean(),
          orderedAt: z.string(),
        }),
      )
      .describe('Gift vouchers the client ordered in the app; the card of a gift is theirs alone'),
    orders: z.array(exportedOrder).describe('Shop orders at this company, by the client’s e-mail'),
  }),
);
export type CustomerExportResponse = z.infer<typeof customerExportSchema>;

export const anonymizedCustomerSchema = responseSchema(
  'AnonymizedCustomer',
  z.strictObject({
    id: z.string(),
    anonymizedAt: z.string(),
    visitsKept: z.number().int().describe('Visits stay (without personal data) for statistics'),
  }),
);
export type AnonymizedCustomerResponse = z.infer<typeof anonymizedCustomerSchema>;

/**
 * Task 21 — the client's GDPR rights, handled by the salon owner (MVP spec: "export and
 * erasure on request, through the salon owner; erasure anonymises the client, visit
 * statistics stay"). Only owners: managers and staff get 403, another organization's
 * client is 404.
 */
@Injectable()
export class CustomerPrivacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly bans: BookingBansService,
    private readonly photos: VisitPhotosService,
  ) {}

  async export(
    m: MembershipContext,
    actorUserId: string,
    customerId: string,
  ): Promise<CustomerExportResponse> {
    const customer = await this.ownersClient(m, customerId);
    if (customer.anonymizedAt) throw customerAnonymized();
    const [
      organization,
      consents,
      visits,
      accounts,
      orders,
      vouchers,
      voucherOrders,
      counterSales,
    ] = await Promise.all([
      this.prisma.organization.findUniqueOrThrow({ where: { id: m.organizationId } }),
      this.prisma.consentRecord.findMany({
        where: { customerId },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.appointment.findMany({
        where: {
          customerId,
          location: { organizationId: m.organizationId },
          status: { notIn: ['held', 'expired'] },
        },
        include: { ...visitExportRows(), location: true, service: true, staff: true },
        orderBy: { startAt: 'asc' },
      }),
      this.prisma.loyaltyAccount.findMany({
        where: { customerId },
        include: {
          transactions: { orderBy: { createdAt: 'asc' } },
          coupons: { orderBy: { createdAt: 'asc' } },
        },
      }),
      customer.email ? companyOrderRows(this.prisma, customer.email, m.organizationId) : [],
      customer.email
        ? this.prisma.giftVoucher.findMany({
            where: {
              person: { email: customer.email },
              location: { organizationId: m.organizationId },
            },
            include: {
              location: { select: { name: true, currency: true } },
              uses: { where: { undoneAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          })
        : [],
      customer.email
        ? this.prisma.giftVoucherOrder.findMany({
            where: {
              person: { email: customer.email },
              location: { organizationId: m.organizationId },
            },
            include: { location: { select: { name: true, currency: true } } },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          })
        : [],
      this.prisma.counterSale.findMany({
        ...counterSaleRows,
        where: {
          ...counterSaleRows.where,
          customerId,
          location: { organizationId: m.organizationId },
        },
      }),
    ]);
    const details = await visitExporter(this.prisma, this.photos, visits);
    await this.audit.record({
      organizationId: m.organizationId,
      actorUserId,
      action: 'customer.exported',
      entityType: 'customer',
      entityId: customerId,
    });
    return {
      exportedAt: new Date().toISOString(),
      salon: { name: organization.name },
      client: {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        language: customer.locale,
        birthday: customer.birthday,
        createdAt: customer.createdAt.toISOString(),
      },
      consents: consents.map((c) => ({
        type: c.type,
        version: c.version,
        granted: c.granted,
        at: c.createdAt.toISOString(),
      })),
      counterSales: exportCounterSales(counterSales, m.organizationId),
      visits: visits.map((a) => ({
        ...details(a, customer),
        start: a.startAt.toISOString(),
        place: a.location.name,
        service: a.service.name,
        specialist: a.staff.displayName,
        status: a.status,
        priceGrosze: a.priceGrosze,
        discountGrosze: a.discountGrosze,
        currency: a.location.currency,
        paid: a.paidAt !== null,
        cancelReason: a.cancelReason,
      })),
      loyalty: accounts.map((account) => ({
        currency: account.currency,
        balance: account.balance,
        history: account.transactions.map((t) => ({
          type: t.type,
          points: t.points,
          at: t.createdAt.toISOString(),
        })),
        coupons: account.coupons.map((c) => ({
          code: c.code,
          name: c.name,
          status: c.status,
          expiresAt: c.expiresAt?.toISOString() ?? null,
        })),
      })),
      vouchers: vouchers.map((v) => ({
        place: v.location.name,
        code: v.code,
        amountGrosze: v.amountGrosze,
        balanceGrosze: v.balanceGrosze,
        currency: v.location.currency,
        validUntil: v.validUntil?.toISOString().slice(0, 10) ?? null,
        payments: v.uses.map((u) => ({
          at: u.createdAt.toISOString(),
          amountGrosze: u.amountGrosze,
        })),
      })),
      voucherOrders: voucherOrders.map((o) => ({
        place: o.location.name,
        number: o.number,
        name: o.buyerName,
        status: o.status,
        amountGrosze: o.amountGrosze,
        currency: o.location.currency,
        gift: o.gift,
        orderedAt: o.createdAt.toISOString(),
      })),
      orders: orders.map(exportOrder),
    };
  }

  /**
   * Erases the personal data: name, phone, email, note, tags, the wishes (mood, drink, free
   * text — task 616), the visits' notes, wishes and cancellation reasons, the contact typed
   * during a hold, the client's name in staff notifications, the manage links and the
   * client's waiting-list entries in the organization's salons (task 616), and the contact on
   * their shop orders there (task A21). The gift vouchers of these salons leave the client's
   * account in the app and stay valid by code; unpaid orders of vouchers are cancelled and the
   * names and wishes on the ordered ones go. Visits, orders, prices and loyalty entries stay without
   * them. Refused while the client has upcoming visits (cancel them first).
   */
  async anonymize(
    m: MembershipContext,
    actorUserId: string,
    customerId: string,
    input: AnonymizeCustomerInput,
  ): Promise<AnonymizedCustomerResponse> {
    return this.prisma.$transaction((tx) => this.erase(tx, m, actorUserId, customerId, input));
  }

  /**
   * The same erasure inside the caller's transaction: for the salon's owner above, and for a client
   * who deletes their own account (`actorUserId` null: nobody of the salon did it).
   */
  async erase(
    tx: Prisma.TransactionClient,
    m: Pick<MembershipContext, 'organizationId' | 'role'>,
    actorUserId: string | null,
    customerId: string,
    input: AnonymizeCustomerInput,
  ): Promise<AnonymizedCustomerResponse> {
    // A first payment updates the visit before referencing the card to open a loyalty
    // account. Take the same locks in the same order, otherwise both requests can deadlock.
    await tx.$executeRaw`SELECT a.id FROM appointment a JOIN location l ON l.id = a.location_id
        WHERE a.customer_id = ${customerId}::uuid AND l.organization_id = ${m.organizationId}::uuid
          AND a.status = 'completed' ORDER BY a.id FOR NO KEY UPDATE OF a`;
    // Wait for bookings already referencing this card (FK key-share lock). Count in
    // a separate statement so READ COMMITTED sees the visit that just committed.
    await tx.$executeRaw`SELECT id FROM customer
        WHERE id = ${customerId}::uuid AND organization_id = ${m.organizationId}::uuid FOR UPDATE`;
    const customer = await this.ownersClient(m, customerId, tx);
    if (customer.anonymizedAt) throw customerAnonymized();
    const now = new Date();
    const upcoming = await tx.appointment.count({
      where: { customerId, status: { in: ['held', 'confirmed'] }, endAt: { gt: now } },
    });
    if (upcoming > 0) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CUSTOMER_HAS_UPCOMING_VISITS',
        'The client has upcoming visits: cancel them before erasing the data',
        [{ path: 'upcoming', message: String(upcoming) }],
      );
    }
    // N23: photos of the client's visits go with the consent to show them.
    await tx.photo.deleteMany({ where: { invib: { appointment: { customerId } } } });
    await tx.invibWork.deleteMany({ where: { appointment: { customerId } } });
    const erasedCard = {
      name: ANONYMIZED_NAME,
      phone: '',
      email: null,
      note: null,
      tags: [],
      birthday: null,
      anonymizedAt: now,
      version: customer.version + 1,
    };
    const result = await tx.customer.updateMany({
      where: { id: customerId, organizationId: m.organizationId, version: input.version },
      data: {
        ...erasedCard,
        wishMood: null,
        wishDrink: null,
        wishDrinkId: null,
        wishDrinkName: null,
        wishNote: null,
      },
    });
    if (result.count !== 1) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'VERSION_CONFLICT',
        'The client was changed by someone else. Reload and try again',
      );
    }
    await tx.resultPhoto.deleteMany({ where: { customerId } });
    await tx.customerView.updateMany({
      where: { organizationId: m.organizationId, customerId },
      data: { customerId: null },
    });
    // Keep the consent decisions and timestamps without the client's network address.
    await tx.consentRecord.updateMany({
      where: { customerId, ip: { not: null } },
      data: { ip: null },
    });
    await tx.cancellationGuardRelease.updateMany({
      where: { customerId, location: { organizationId: m.organizationId } },
      data: { note: null },
    });
    const visits = await tx.appointment.findMany({
      where: { customerId, location: { organizationId: m.organizationId } },
      select: { id: true },
    });
    const ids = visits.map((v) => v.id);
    // Keep the audit trail and amounts, including old cancellations logged with free text.
    // Older downloads of the client list kept the searched text, maybe this client's name.
    await tx.$executeRaw`UPDATE audit_log SET metadata = jsonb_set(metadata, '{filters,search}', 'true')
        WHERE organization_id = ${m.organizationId}::uuid AND action = 'customers.exported'
          AND jsonb_typeof(metadata #> '{filters,search}') = 'string'`;
    await tx.$executeRaw`UPDATE audit_log SET metadata = metadata - 'reason'
        WHERE organization_id = ${m.organizationId}::uuid AND metadata ? 'reason'
          AND ((entity_type = 'customer' AND entity_id = ${customerId}::uuid)
            OR (entity_type = 'appointment' AND entity_id = ANY(${ids}::uuid[])))`;
    if (ids.length > 0) {
      // The payment belongs to this visit. The voucher itself may be someone else's gift.
      await tx.giftVoucherUse.updateMany({
        where: { appointmentId: { in: ids }, note: { not: null } },
        data: { note: null },
      });
      await tx.appointment.updateMany({
        where: { id: { in: ids } },
        data: {
          note: null,
          paymentNote: null,
          cancelReason: null,
          holdContact: Prisma.DbNull,
          wishMood: null,
          wishDrink: null,
          wishDrinkId: null,
          wishDrinkName: null,
          wishNote: null,
        },
      });
      // Free text the client or staff typed when cancelling, also in the queued e-mails.
      await tx.$executeRaw`UPDATE appointment_event SET data = data - 'reason' WHERE appointment_id = ANY(${ids}::uuid[]) AND data ? 'reason'`;
      await tx.$executeRaw`UPDATE notification_outbox SET payload = payload - 'reason' WHERE payload ? 'reason' AND payload->>'appointmentId' = ANY(${ids})`;
      await this.redactNotifications(tx, m.organizationId, customer.name, ids);
      await tx.appointmentAccessToken.deleteMany({ where: { appointmentId: { in: ids } } });
      // Task 80b: the client's example photos.
      await tx.visitPhoto.deleteMany({ where: { appointmentId: { in: ids } } });
      await tx.appointment.updateMany({
        where: { id: { in: ids } },
        data: { exampleWorkId: null },
      });
    }
    // "Refer a friend": the personal code goes, so it stops working and no reward is owed for
    // friends still to come. Their visits keep the discount; what was credited stays in the
    // ledger without a name. As somebody's friend this client is shown without a name from now.
    await tx.referralCode.deleteMany({ where: { customerId } });
    // Task A15: a specialist's picks keep a hash of the e-mail they were sent to.
    await tx.recommendation.deleteMany({ where: { customerId } });
    if (customer.email) await this.eraseContact(tx, m.organizationId, customer.email, now);
    // The salon itself wants to forget the client: a ban kept from an earlier account goes too.
    if (actorUserId) await this.bans.forget(tx, m.organizationId, customer.email);
    // A retry of POST /customers must still return a valid card, even if it had no visits.
    await tx.$executeRaw`UPDATE idempotency_key
        SET response_body = response_body || ${JSON.stringify(erasedCard)}::jsonb
        WHERE response_body->>'id' = ${customer.id} AND response_body ? 'anonymizedAt'`;
    await this.emptyReplies(tx, ids);
    await this.redactPaymentReplies(tx, customer.id, ids);
    await this.audit.record(
      {
        organizationId: m.organizationId,
        actorUserId,
        action: 'customer.anonymized',
        entityType: 'customer',
        entityId: customerId,
      },
      tx,
    );
    return { id: customerId, anonymizedAt: now.toISOString(), visitsKept: ids.length };
  }

  /**
   * What an organization keeps by the client's e-mail rather than on a card: vouchers, the Market
   * basket, shop orders and the waiting list. A client may have these without ever having a card.
   */
  async eraseContact(
    tx: Prisma.TransactionClient,
    organizationId: string,
    email: string,
    now = new Date(),
  ): Promise<void> {
    // Task A19L: the Market basket belongs to the client's account and can hold offers of other
    // companies, so only this organization's part of it goes.
    // Its lock also keeps an order from that basket out until this commits, so none is missed below.
    // After the visits: a payment that was linking a voucher has finished by now.
    const kept = await unlinkVouchers(tx, email, organizationId);
    await forgetBasketPart(tx, email, organizationId);
    kept.push(...(await forgetOrders(tx, email, organizationId)));
    await this.emptyReplies(tx, kept);
    // Task 616: the waiting list keeps the client by e-mail, not by card. Open entries are
    // closed (an offered time goes back), and the name, e-mail and phone leave every entry
    // in the organization's salons.
    const where = {
      email: sameText(email),
      location: { organizationId: organizationId },
    };
    const offered = await tx.waitlistEntry.findMany({
      where: { ...where, status: 'offered', offerAppointmentId: { not: null } },
      select: { offerAppointmentId: true },
    });
    await tx.waitlistEntry.updateMany({
      where: { ...where, status: { in: ['waiting', 'notified', 'offered'] } },
      data: { status: 'cancelled', cancelledAt: now },
    });
    const holds = offered.map((e) => e.offerAppointmentId!).filter(Boolean);
    if (holds.length > 0) {
      await tx.appointment.updateMany({
        where: { id: { in: holds }, status: 'held', location: where.location },
        data: { status: 'expired', holdContact: Prisma.DbNull },
      });
    }
    // Unconfirmed bookings have no customerId. Expired holds can retain both the
    // contact and a separate verification email, even after the contact ages out.
    const expired = Prisma.sql`a.location_id = l.id AND l.organization_id = ${organizationId}::uuid
          AND a.customer_id IS NULL
          AND (a.status = 'expired' OR (a.status = 'held' AND a.hold_expires_at <= ${now}))`;
    await tx.$executeRaw`DELETE FROM verification_code c USING appointment a, location l
          WHERE c.appointment_id = a.id AND ${expired} AND lower(c.email) = lower(${email})`;
    // Literal equality: "_" and "%" in an email must never match another person's hold.
    await tx.$executeRaw`UPDATE appointment a SET hold_contact = NULL FROM location l
          WHERE ${expired} AND lower(a.hold_contact->>'email') = lower(${email})`;
    await tx.waitlistEntry.updateMany({
      where,
      data: { name: ANONYMIZED_NAME, email: ANONYMIZED_EMAIL, phone: null },
    });
  }

  /**
   * The answers kept for a day for repeated requests hold the contact too. The rows stay, so
   * a late repeat still does nothing twice; it gets an empty answer.
   */
  private async emptyReplies(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
    await tx.$executeRaw`UPDATE idempotency_key SET response_body = 'null'::jsonb
      WHERE response_body->>'id' = ANY(${ids})
         OR response_body->'appointment'->>'id' = ANY(${ids})`;
  }

  private async redactNotifications(
    tx: Prisma.TransactionClient,
    organizationId: string,
    customerName: string,
    ids: string[],
  ) {
    const name = JSON.stringify(ANONYMIZED_NAME);
    // Unlike individual alerts, the evening list stores the appointment id inside each row.
    await tx.$executeRaw`
      UPDATE notification SET data = jsonb_set(data, '{visits}', (
        SELECT jsonb_agg(CASE WHEN visit->>'appointmentId' = ANY(${ids})
          THEN jsonb_set(visit, '{customerName}', ${name}::jsonb) ELSE visit END ORDER BY n)
        FROM jsonb_array_elements(data->'visits') WITH ORDINALITY AS visits(visit, n)))
      WHERE organization_id = ${organizationId}::uuid AND type = 'visits.unclosed'
        AND EXISTS (SELECT FROM jsonb_array_elements(data->'visits') visit
                    WHERE visit->>'appointmentId' = ANY(${ids}))`;

    // Morning wishes have no id. Match the salon, local slot, specialist and client together.
    // Individual alerts also give us the original slot/name if the visit has since moved.
    await tx.$executeRaw`
      WITH slots AS (
        SELECT a.location_id::text AS location, to_char(a.start_at AT TIME ZONE l.timezone, 'YYYY-MM-DD') AS day,
          to_char(a.start_at AT TIME ZONE l.timezone, 'HH24:MI') AS time, s.display_name AS staff, ${customerName}::text AS client
        FROM appointment a JOIN location l ON l.id = a.location_id JOIN staff_member s ON s.id = a.staff_id
        WHERE a.id = ANY(${ids}::uuid[])
        UNION
        SELECT data->>'locationId', data->>'date', data->>'time', data->>'staffName', data->>'customerName'
        FROM notification WHERE organization_id = ${organizationId}::uuid AND appointment_id = ANY(${ids}::uuid[])
      )
      UPDATE notification alert SET data = jsonb_set(data, '{summary,wishes}', (
        SELECT coalesce(jsonb_agg(wish ORDER BY n), '[]'::jsonb)
        FROM jsonb_array_elements(data #> '{summary,wishes}') WITH ORDINALITY AS items(wish, n)
        WHERE NOT EXISTS (
          SELECT FROM slots WHERE slots.location = alert.data->>'locationId' AND slots.day = alert.data->>'date'
            AND slots.time = wish->>'time' AND slots.staff = wish->>'staffName' AND slots.client = wish->>'customerName'
        )))
      WHERE organization_id = ${organizationId}::uuid AND type = 'summary.morning'
        AND (data->>'locationId', data->>'date') IN (SELECT location, day FROM slots)
        AND jsonb_array_length(data #> '{summary,wishes}') > 0`;
    await tx.$executeRaw`UPDATE notification SET data = jsonb_set(data, '{customerName}', ${name}::jsonb)
      WHERE organization_id = ${organizationId}::uuid AND appointment_id = ANY(${ids}::uuid[]) AND data ? 'customerName'`;
  }

  // Adjustments and voucher payments return a history. Keep its amounts and order on
  // retry, including other people's payments on the same voucher.
  private async redactPaymentReplies(
    tx: Prisma.TransactionClient,
    customerId: string,
    ids: string[],
  ) {
    const name = JSON.stringify(ANONYMIZED_NAME);
    await tx.$executeRaw`
      UPDATE idempotency_key SET response_body = jsonb_set(
        jsonb_set(response_body, '{customer,name}', ${name}::jsonb), '{transactions}',
        to_jsonb(ARRAY(SELECT jsonb_set(item, '{customer,name}', ${name}::jsonb) || '{"note": null}'
          FROM jsonb_array_elements(response_body->'transactions') WITH ORDINALITY AS history(item, n) ORDER BY n)))
      WHERE response_body->'customer'->>'id' = ${customerId}
        AND jsonb_typeof(response_body->'transactions') = 'array'`;
    // The same entries once more, under the balance of each currency.
    await tx.$executeRaw`
      UPDATE idempotency_key SET response_body = jsonb_set(response_body, '{accounts}',
        to_jsonb(ARRAY(SELECT jsonb_set(account, '{transactions}',
          to_jsonb(ARRAY(SELECT jsonb_set(item, '{customer,name}', ${name}::jsonb) || '{"note": null}'
            FROM jsonb_array_elements(account->'transactions') WITH ORDINALITY AS history(item, n) ORDER BY n)))
          FROM jsonb_array_elements(response_body->'accounts') WITH ORDINALITY AS list(account, n) ORDER BY n)))
      WHERE response_body->'customer'->>'id' = ${customerId}
        AND jsonb_typeof(response_body->'accounts') = 'array'`;
    if (!ids.length) return;
    await tx.$executeRaw`
      UPDATE idempotency_key SET response_body = jsonb_set(response_body, '{uses}',
        to_jsonb(ARRAY(SELECT CASE WHEN payment->>'appointmentId' = ANY(${ids})
          THEN payment || '{"note": null}' ELSE payment END
          FROM jsonb_array_elements(response_body->'uses') WITH ORDINALITY AS payments(payment, n) ORDER BY n)))
      WHERE response_body->'voucher'->>'id' IN (
        SELECT voucher_id::text FROM gift_voucher_use WHERE appointment_id = ANY(${ids}::uuid[]))
        AND jsonb_typeof(response_body->'uses') = 'array'`;
  }

  private async ownersClient(
    m: Pick<MembershipContext, 'organizationId' | 'role'>,
    customerId: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const customer = await db.customer.findFirst({
      where: { id: customerId, organizationId: m.organizationId },
    });
    if (!customer) throw notFound('Customer');
    if (m.role !== 'owner') throw forbidden();
    return customer;
  }
}
