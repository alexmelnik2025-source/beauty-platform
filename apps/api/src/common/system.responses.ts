import { z } from 'zod';
import { responseSchema } from './openapi';

/**
 * Small responses outside the salon and client areas: the bell in the cabinet, Web Push,
 * salon photos, the email queue for platform administrators and the health check.
 */

/** Notification kinds: appointment events people in the salon are told about. */
export const NOTIFICATION_TYPES = [
  'appointment.booked',
  'appointment.created',
  'appointment.rescheduled',
  'appointment.cancelled',
  'appointment.product_added',
  // Automation (owner 08.12.2026): what the app tells the salon by itself.
  'summary.morning',
  'summary.daily',
  'visits.unclosed',
  'settlement.reminder',
  'shop.sync_failed',
  'shop.low_stock',
  'shop.order_new',
  'shop.order_cancelled',
  'voucher.order_new',
  'review.new',
  'review.private',
  'appointment.awaiting_approval',
  'summary.monthly',
  'statement.monthly',
] as const;

/** AU-C1: one visit of the day in the morning summary, with the client's wishes. */
const summaryWishSchema = z.strictObject({
  time: z.string().describe('HH:MM, location-local'),
  staffName: z.string(),
  customerName: z.string().nullable(),
  mood: z.enum(['chat', 'quiet', 'relax']).nullable(),
  drink: z
    .string()
    .nullable()
    .describe('The drink the client chose: its name in the salon menu, or coffee / tea / water'),
});

/** AU-C2: a visit of the day not closed yet. */
const openVisitSchema = z.strictObject({
  appointmentId: z.string(),
  time: z.string().describe('HH:MM, location-local'),
  staffName: z.string(),
  serviceName: z.string(),
  customerName: z.string().nullable(),
});

/** Next to a commission percent, so that nobody takes it for a part of the full price. */
export const commissionBaseSchema = z
  .enum(['net', 'mixed'])
  .optional()
  .describe(
    "The percent was counted from the amount without VAT ('net') or, in a part of the period only, both ways ('mixed'); absent = from the full amount",
  );

/** AU-C10: a specialist's own numbers of one month (their row of «Wypłaty dla zespołu»). */
export const statementFieldsSchema = z.strictObject({
  month: z.string().describe('YYYY-MM'),
  currency: z.string(),
  staffName: z.string(),
  visits: z.number().int(),
  revenueGrosze: z.number().int(),
  commissionPercent: z.number().nullable(),
  commissionBase: commissionBaseSchema,
  commissionGrosze: z.number().int(),
  productsGrosze: z.number().int(),
  productCommissionPercent: z.number(),
  productCommissionBase: commissionBaseSchema,
  productCommissionGrosze: z.number().int(),
  tipsGrosze: z.number().int(),
  payoutGrosze: z.number().int(),
});

export const notificationDataSchema = z
  .strictObject({
    locationId: z.string(),
    start: z.string().optional().describe('Appointment kinds: the start (ISO instant)'),
    date: z
      .string()
      .describe(
        'Location-local date, YYYY-MM-DD: of the appointment, of the summarised day, or of the alert',
      ),
    time: z
      .string()
      .describe('Location-local time, HH:MM: the appointment start, or when the alert was made'),
    serviceName: z.string().optional().describe('Appointment kinds only'),
    staffName: z
      .string()
      .optional()
      .describe('Appointment kinds; summary.morning / visits.unclosed: the one specialist'),
    customerName: z
      .string()
      .nullable()
      .optional()
      .describe('Appointment kinds; voucher.order_new: who ordered it'),
    by: z.enum(['client', 'salon']).optional().describe('Appointment kinds: who made the change'),
    products: z
      .array(z.string())
      .optional()
      .describe(
        '"Dodaj produkt do wizyty": for an online booking, the products the client chose to buy, as "Name ×quantity" — the salon puts them aside; for product_added, the product the client just added to the booked visit; summary.morning: the products to prepare for the day; left out when none',
      ),
    shift: z
      .strictObject({
        staffId: z.string(),
        missing: z.number().int(),
        kind: z.enum(['end', 'repeat', 'morning', 'manager']),
      })
      .optional(),
    summary: z
      .strictObject({
        visits: z.number().int(),
        byStaff: z.array(z.strictObject({ staffName: z.string(), visits: z.number().int() })),
        newClients: z.number().int().describe('Clients on their first visit in the salon'),
        wishes: z.array(summaryWishSchema),
      })
      .optional()
      .describe('summary.morning (AU-C1): the day of the whole salon or of one specialist'),
    visits: z
      .array(openVisitSchema)
      .optional()
      .describe('visits.unclosed (AU-C2): visits that started and are not closed yet'),
    errorCode: z.string().optional().describe('shop.sync_failed (AU-C6): the last error'),
    failures: z.number().int().optional().describe('shop.sync_failed: failed renewals in a row'),
    productId: z.string().optional().describe('shop.low_stock (AU-C7)'),
    productName: z.string().optional(),
    stock: z.number().int().optional().describe('shop.low_stock: pieces left'),
    threshold: z.number().int().optional().describe('shop.low_stock: the «Kończy się» level'),
    order: z
      .strictObject({
        id: z.string(),
        number: z.string().describe('"#" and the first 8 characters of the id'),
        pickup: z
          .strictObject({ date: z.string(), time: z.string() })
          .nullable()
          .describe('Location-local, when the alert was made; null: sent by courier'),
      })
      .optional()
      .describe('shop.order_new / shop.order_cancelled: the order of this salon'),
    voucherOrder: z
      .strictObject({
        id: z.string(),
        number: z.number().int(),
        amountGrosze: z.number().int(),
        currency: z.string(),
      })
      .optional()
      .describe('voucher.order_new: a gift voucher ordered in the client app, to be paid here'),
    waitingHours: z
      .number()
      .int()
      .optional()
      .describe('appointment.awaiting_approval (AU-C9): hours the booking has waited'),
    monthly: z
      .strictObject({
        month: z.string().describe('YYYY-MM'),
        currency: z.string(),
        revenueGrosze: z.number().int(),
        ownerEarningsGrosze: z.number().int(),
        visits: z.number().int().describe('Visits that took place'),
        noShows: z.number().int(),
        payouts: z.array(z.strictObject({ staffName: z.string(), payoutGrosze: z.number().int() })),
        topServices: z.array(z.strictObject({ name: z.string(), completed: z.number().int() })),
      })
      .optional()
      .describe('summary.monthly (AU-C4): the month before, as «Raporty» show it; owners only'),
    statement: statementFieldsSchema
      .optional()
      .describe('statement.monthly (AU-C10): the specialist’s own numbers of the month before'),
  })
  .describe('What to show without another request. Never client contacts');
export type NotificationData = z.infer<typeof notificationDataSchema>;

export const notificationSchema = responseSchema(
  'Notification',
  z.strictObject({
    id: z.string(),
    organizationId: z.string(),
    type: z
      .enum(NOTIFICATION_TYPES)
      .describe(
        'booked = online by a client, created = by the salon, rescheduled, cancelled, product_added = the client added a product to a booked visit (NB-2); automation (08.12.2026): summary.morning (08:30 plan of the day), summary.daily (open daily-report for the local date), visits.unclosed (22:00), settlement.reminder (controlled accounting), shop.sync_failed (Base failed twice in a row), shop.low_stock («Kończy się»), shop.order_new and shop.order_cancelled (a shop order came in / its client cancelled it), review.new and review.private (new review or private message), voucher.order_new (a client ordered a gift voucher and will pay for it here), appointment.awaiting_approval (an online booking waits too long), summary.monthly (the 1st, owners), statement.monthly (the 1st, each specialist their own)',
      ),
    appointmentId: z.string().nullable(),
    data: notificationDataSchema,
    read: z.boolean(),
    createdAt: z.string(),
  }),
);
export type NotificationResponse = z.infer<typeof notificationSchema>;

export const notificationListSchema = responseSchema(
  'NotificationList',
  z.array(notificationSchema),
);

export const openVisitsSchema = responseSchema(
  'OpenVisits',
  z.strictObject({
    total: z.number().int().describe('All visits not closed yet, also those not listed'),
    days: z
      .array(z.strictObject({ date: z.string(), count: z.number().int() }))
      .describe('Location-local days with open visits, newest first'),
    visits: z
      .array(openVisitSchema.extend({ date: z.string().describe('Location-local, YYYY-MM-DD') }))
      .describe('Newest day first, by time within a day; at most `limit`'),
  }),
);
export type OpenVisitsResponse = z.infer<typeof openVisitsSchema>;

export const unreadCountSchema = responseSchema(
  'UnreadCount',
  z.strictObject({ unread: z.number().int() }),
);

export const notificationsMarkedSchema = responseSchema(
  'NotificationsMarked',
  z.strictObject({ updated: z.number().int().describe('How many became read') }),
);

export const pushPublicKeySchema = responseSchema(
  'PushPublicKey',
  z.strictObject({
    publicKey: z.string().nullable().describe('null: push messages are off on this server'),
  }),
);
export type PushPublicKeyResponse = z.infer<typeof pushPublicKeySchema>;

export const photoSchema = responseSchema(
  'Photo',
  z.strictObject({
    id: z.string(),
    url: z.string().describe('Path on this API, the same for every client: /v1/public/photos/<id>'),
    contentType: z.string(),
    sizeBytes: z.number().int(),
    createdAt: z.string(),
  }),
);
export type PhotoResponse = z.infer<typeof photoSchema>;

export const photoListSchema = responseSchema('PhotoList', z.array(photoSchema));

export const outboxStatsSchema = responseSchema(
  'OutboxStats',
  z.strictObject({
    status: z.enum(['ok', 'warning']),
    problems: z
      .array(z.string())
      .describe('failed = some emails were given up on; stuck = a due email waits too long'),
    pending: z.number().int(),
    due: z.number().int(),
    oldestDueSeconds: z.number().int(),
    failed: z.number().int(),
    sentLast24h: z.number().int(),
  }),
);
export type OutboxStats = z.infer<typeof outboxStatsSchema>;

export const failedEmailSchema = responseSchema(
  'FailedEmail',
  z.strictObject({
    id: z.string(),
    type: z.string(),
    appointmentId: z.string().nullable(),
    attempts: z.number().int(),
    lastError: z.string().nullable(),
    createdAt: z.string(),
    lastAttemptAt: z.string(),
  }),
);
export type FailedEmail = z.infer<typeof failedEmailSchema>;

export const failedEmailListSchema = responseSchema('FailedEmailList', z.array(failedEmailSchema));

export const emailsRequeuedSchema = responseSchema(
  'EmailsRequeued',
  z.strictObject({ requeued: z.number().int() }),
);

export const healthSchema = responseSchema(
  'Health',
  z.strictObject({
    status: z.enum(['ok', 'error']),
    checks: z.strictObject({ database: z.enum(['up', 'down']) }),
    time: z.string(),
  }),
);
export type HealthResponse = z.infer<typeof healthSchema>;
