import { promoSnapshot } from './promo.schemas';
import { visitWishesSchema } from './visit-wishes';
import { z } from 'zod';
import {
  appointmentSourceSchema,
  appointmentStatusSchema,
  cancelledBySchema,
  localeSchema,
  paymentMethodSchema,
} from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';
import { visitTaxFields } from '../reports/sales-tax';
import { loyaltyRewardKindSchema } from '../loyalty/loyalty.schemas';

const visitCouponFields = {
  id: z.string(),
  code: z.string(),
  name: z.string(),
  kind: loyaltyRewardKindSchema,
  discountPercent: z.number().int().nullable(),
  version: z.number().int(),
};

/** What the salon sees in the calendar, appointment cards, client cards and time blocks. */

export const appointmentSchema = responseSchema(
  'Appointment',
  z.strictObject({
    id: z.string(),
    locationId: z.string(),
    status: appointmentStatusSchema,
    promoCode: promoSnapshot.optional(),
    source: appointmentSourceSchema.describe(
      'online = booked by the client, manual = by the salon',
    ),
    start: z.string(),
    end: z.string(),
    blockedUntil: z.string().describe('end plus the cleanup time of the service'),
    date: z.string().describe('Location-local date, YYYY-MM-DD'),
    time: z.string().describe('Location-local start time, HH:MM'),
    staff: z.strictObject({ id: z.string(), displayName: z.string() }),
    service: z.strictObject({ id: z.string(), name: z.string() }),
    customer: z
      .strictObject({
        id: z.string(),
        name: z.string(),
        phone: z.string().nullable().describe('null when the caller may not see client contacts'),
        email: z.string().nullable().describe('null when the caller may not see client contacts'),
        birthdayToday: z
          .boolean()
          .describe(
            "Task 243: the visit is on the client's birthday (the salon's day); false when the caller may not see client contacts",
          ),
      })
      .nullable(),
    priceGrosze: z
      .number()
      .int()
      .nullable()
      .describe('Hundredths of the location currency; null when a staff member may not see prices'),
    discountGrosze: z
      .number()
      .int()
      .nullable()
      .describe(
        'Total discount taken off priceGrosze (the client pays the difference); null when prices are hidden',
      ),
    coupons: z
      .array(
        z.strictObject({
          ...visitCouponFields,
          discountGrosze: z.number().int().nullable().describe('null when prices are hidden'),
        }),
      )
      .describe('Loyalty coupons used on this visit (task 10d)'),
    tierDiscount: z
      .strictObject({
        name: z.string(),
        discountPercent: z.number().int(),
        discountGrosze: z.number().int().nullable().describe('null when prices are hidden'),
      })
      .nullable()
      .describe("The client's tier discount used on this visit (task 10e), as it was then"),
    staffChosenByClient: z
      .boolean()
      .describe('The client chose this staff member themselves (not "any staff member")'),
    firstVisit: z.boolean().describe('No completed visit of this client before this appointment'),
    durationMinutes: z.number().int(),
    bufferMinutes: z.number().int(),
    note: z.string().nullable(),
    wishes: visitWishesSchema,
    holdExpiresAt: z.string().nullable(),
    clientConfirmedAt: z.string().nullable().optional(),
    awaitingApproval: z
      .boolean()
      .describe(
        'Task 161b: booked online by a client the cancellation guard marks; the salon accepts (approve) or cancels it',
      ),
    owedGrosze: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe(
        'Unpaid amount from the missed-visit notice accepted at booking. Null when absent, settled or hidden.',
      ),
    cancelledAt: z.string().nullable(),
    cancelledBy: cancelledBySchema.nullable(),
    cancelReason: z.string().nullable(),
    paidAt: z
      .string()
      .nullable()
      .describe('When the staff marked the visit as paid (this earns loyalty stamps or points)'),
    paymentMethod: paymentMethodSchema
      .nullable()
      .describe(
        'Task 227: how the client paid, as the staff marked it; null = not said or not paid',
      ),
    tipGrosze: z
      .number()
      .int()
      .describe(
        'Task 229: the tip the client left, in hundredths of the salon currency (0 = none); not part of the price',
      ),
    paymentNote: z
      .string()
      .nullable()
      .optional()
      .describe(
        'What the staff noted about the payment; staff only. null when there is none or the caller may not change this visit',
      ),
    reservedProducts: z
      .array(
        z.strictObject({
          id: z.string().describe('The reservation'),
          productId: z.string().nullable().describe('null when the product was removed later'),
          name: z.string().describe('The product name when it was put aside'),
          quantity: z.number().int(),
          afterVisitPickup: z
            .boolean()
            .describe('Ordered to pick up after the visit ("Jak było?"), not before it'),
        }),
      )
      .optional()
      .describe(
        'Products the client put aside for this visit that wait to be handed over ("Dodaj produkt do wizyty", "Odbiorę przy wizycie"); oldest first. Always sent by the server (empty when none); optional only so older app builds and fixtures keep compiling',
      ),
    version: z.number().int(),
    createdAt: z.string(),
  }),
);
export type AppointmentResponse = z.infer<typeof appointmentSchema>;

export const appointmentListSchema = responseSchema('AppointmentList', z.array(appointmentSchema));

export const lastVisitSchema = responseSchema(
  'LastVisit',
  z.strictObject({
    lastVisit: z
      .strictObject({
        start: z.string(),
        date: z.string().describe('Location-local date, YYYY-MM-DD'),
        service: appointmentSchema.shape.service,
        staff: appointmentSchema.shape.staff,
        note: z.string().nullable(),
        usedProducts: z.array(z.strictObject({ id: z.string(), name: z.string() })),
        rhythmDays: z
          .number()
          .int()
          .nullable()
          .describe('Median gap between earlier visible completed visits, or null below two gaps'),
        wishes: visitWishesSchema
          .nullable()
          .describe('Remembered customer wishes, only with viewClientNotes'),
      })
      .nullable()
      .describe('Latest earlier completed visit at this location visible to the caller, or null'),
  }),
);
export type LastVisitResponse = z.infer<typeof lastVisitSchema>;

export const appointmentDetailSchema = responseSchema(
  'AppointmentDetail',
  appointmentSchema.extend({
    autoCompletedAt: z.string().optional(),
    paidBonusGrosze: z.number().int().optional(),
    tipMethod: z.union([paymentMethodSchema, z.literal('voucher')]).optional(),
    tipPaidOut: z.boolean().optional(),
    checkoutMethod: z.string().optional(),
    splitCashGrosze: z.number().int().optional(),
    checkoutServices: z
      .array(z.strictObject({ id: z.string(), name: z.string(), priceGrosze: z.number().int() }))
      .optional(),
    serviceOptions: z
      .array(z.strictObject({ id: z.string(), name: z.string(), priceGrosze: z.number().int() }))
      .optional(),
    productsGrosze: z.number().int().optional(),
    voucherGrosze: z.number().int().optional(),
    salesTax: z
      .strictObject(visitTaxFields)
      .optional()
      .describe(
        'Only for a salon in the USA, on top of every other amount here: left out elsewhere. Of a paid visit what was taken, with the products in productsGrosze. Before the payment what the bill as it is now would have; with services or a discount added at checkout count it again: (services after discounts and bonuses) × servicePercent and products × productPercent, each rounded once, half up. Vouchers and the tip do not change it',
      ),
    availableBonusGrosze: z
      .number()
      .int()
      .optional()
      .describe(
        'Amount this visit can pay now from the client’s balance in this salon, in hundredths of its currency',
      ),
    availableBonusServiceGrosze: z
      .number()
      .int()
      .optional()
      .describe(
        'Only for a salon in the USA. How much of availableBonusGrosze may pay for the service, by the rules of the programme and the gift vouchers already taken. A payment with bonuses pays for the service up to this sum and with the rest for the products: both are then taxed less by exactly that',
      ),
    history: z.array(
      z.strictObject({
        type: z.string(),
        actor: z.string(),
        actorName: z.string().optional(),
        at: z.string(),
        data: z.unknown(),
      }),
    ),
  }),
);
export type AppointmentDetailResponse = z.infer<typeof appointmentDetailSchema>;

export const visitPriceQuoteSchema = responseSchema(
  'VisitPriceQuote',
  z.strictObject({
    priceGrosze: z.number().int().describe('With the specialist’s own price and happy hours'),
    salesTax: z
      .strictObject(visitTaxFields)
      .optional()
      .describe('Only for a salon in the USA, by the rates of the day of the visit'),
    dueGrosze: z
      .number()
      .int()
      .describe('The price with the sales tax: send it back as `dueGrosze` of the new visit'),
  }),
);
export type VisitPriceQuote = z.infer<typeof visitPriceQuoteSchema>;

export const customerSchema = responseSchema(
  'Customer',
  z.strictObject({
    id: z.string(),
    name: z.string(),
    phone: z.string().nullable().describe('null when the caller may not see client contacts'),
    email: z.string().nullable().describe('null when the caller may not see client contacts'),
    locale: localeSchema,
    note: z.string().nullable().describe('null when the caller may not see notes and tags'),
    tags: z.array(z.string()).nullable(),
    birthday: z
      .string()
      .nullable()
      .describe(
        '"MM-DD", no year (task 240); null when unknown or the caller may not see client contacts',
      ),
    anonymizedAt: z
      .string()
      .nullable()
      .describe('When the owner erased the personal data (GDPR); the name is then "—"'),
    version: z.number().int(),
    createdAt: z.string(),
  }),
);
export type CustomerResponse = z.infer<typeof customerSchema>;

export const customerListSchema = responseSchema('CustomerList', z.array(customerSchema));

/** «Мои клиенты»: who came to this specialist. Contacts are never part of the list. */
export const myClientListSchema = responseSchema(
  'MyClientList',
  z.strictObject({
    total: z.number().int().describe('All clients found, not only this page'),
    items: z.array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        visits: z.number().int().describe('Visits with this specialist that took place'),
        lastVisitAt: z.string().describe('Start of the latest of these visits'),
      }),
    ),
  }),
);
export type MyClientListResponse = z.infer<typeof myClientListSchema>;

/** Task 224: the labels the salon gave its clients, to filter the client list by one. */
export const customerTagsSchema = responseSchema(
  'CustomerTags',
  z.strictObject({
    tags: z
      .array(
        z.strictObject({
          tag: z.string(),
          clients: z.number().int().describe('Clients with this label the caller can see'),
        }),
      )
      .describe(
        'Most used first, then alphabetically; at most 50. Empty when the caller may not see notes and tags',
      ),
  }),
);
export type CustomerTagsResponse = z.infer<typeof customerTagsSchema>;

/** Task 273: how many clients each quick filter above the client list would show. */
export const customerSegmentsSchema = responseSchema(
  'CustomerSegments',
  z.strictObject({
    birthdays: z
      .number()
      .int()
      .nullable()
      .describe(
        'Clients with a birthday in the next 7 days (today included); null without the permission to see client contacts',
      ),
    consented: z
      .number()
      .int()
      .nullable()
      .describe(
        'Clients whose latest answer about the salon messages is "yes"; null without the permission to see client contacts',
      ),
    newcomers: z
      .number()
      .int()
      .describe('Clients whose first visit that took place was in the last 30 days'),
    overdue: z
      .number()
      .int()
      .describe('Clients past their usual time to come back, with nothing booked ahead'),
    noShows: z
      .number()
      .int()
      .describe('Clients who did not come at least once in the last 365 days'),
    once: z
      .number()
      .int()
      .describe('Clients who came on one day only, 30–365 days ago, with nothing booked ahead'),
  }),
);
export type CustomerSegmentsResponse = z.infer<typeof customerSegmentsSchema>;

export const customerDetailSchema = responseSchema(
  'CustomerDetail',
  customerSchema.extend({
    marketingConsent: z.boolean().nullable().describe('null for staff members'),
    visits: z
      .array(
        z.strictObject({
          id: z.string(),
          locationId: z.string(),
          start: z.string(),
          status: appointmentStatusSchema,
          serviceName: z.string(),
          staffName: z.string(),
        }),
      )
      .describe('Staff without viewClientHistory get only their own appointments with this client'),
    summary: z
      .strictObject({
        completed: z.number().int().describe('Visits that took place'),
        noShow: z.number().int().describe('Times the client did not come'),
        cancelledByClient: z.number().int(),
        cancelledBySalon: z.number().int(),
        upcoming: z.number().int().describe('Confirmed visits still ahead'),
        firstVisitAt: z.string().nullable().describe('Start of the first visit that took place'),
        lastVisitAt: z.string().nullable().describe('Start of the latest visit that took place'),
        rhythmDays: z
          .number()
          .int()
          .nullable()
          .describe(
            'Task 250: the client usually comes back every so many days (the median between visits that took place on different days); null with fewer than 3 such visits',
          ),
        favoriteService: z
          .strictObject({ name: z.string(), visits: z.number().int() })
          .nullable()
          .describe(
            'Task 261: the service the client had most often (visits that took place, by name; the latest wins a tie); null below 2 such visits',
          ),
        favoriteStaff: z
          .strictObject({ name: z.string(), visits: z.number().int() })
          .nullable()
          .describe(
            'Task 261: the specialist the client went to most often (visits that took place); null below 2 such visits',
          ),
        paid: z
          .array(
            z.strictObject({
              currency: z.string().describe('ISO 4217 code of the salon'),
              amountGrosze: z
                .number()
                .int()
                .describe('Paid visits after coupons, in hundredths of the currency'),
              visits: z
                .number()
                .int()
                .describe(
                  'Task 285: how many paid visits make up the sum (for "Średnio za wizytę")',
                ),
            }),
          )
          .nullable()
          .describe('One row per currency of the salons; null for staff members'),
        tips: z
          .array(
            z.strictObject({
              currency: z.string().describe('ISO 4217 code of the salon'),
              amountGrosze: z
                .number()
                .int()
                .describe('Tips the client left, in hundredths of the currency'),
              visits: z.number().int().describe('How many visits had a tip'),
            }),
          )
          .nullable()
          .describe(
            'Task 287: tips the client left on visits that took place (not part of the revenue), one row per currency; empty when none; null for staff members',
          ),
        discounts: z
          .array(
            z.strictObject({
              currency: z.string().describe('ISO 4217 code of the salon'),
              amountGrosze: z
                .number()
                .int()
                .describe('What the discounts took off, in hundredths of the currency'),
              visits: z.number().int().describe('How many paid visits had a discount'),
            }),
          )
          .nullable()
          .describe(
            'Task 307: what the client saved on paid visits — loyalty coupons, the tier discount and happy hours — one row per currency; empty when none; null for staff members',
          ),
        usualPayment: z
          .strictObject({ method: paymentMethodSchema, visits: z.number().int() })
          .nullable()
          .describe(
            'Task 290: how the client usually pays — the most frequent payment method on the paid visits that have one (the latest wins a tie); null below 2 such visits and for staff members',
          ),
        ratings: z
          .strictObject({
            reviews: z.number().int().describe('Reviews the client left'),
            average: z.number().describe('Average stars (1–5, one decimal)'),
          })
          .nullable()
          .describe(
            'Task 301: how the client rated the visits ("Oceny") — reviews of the visits counted here; null without reviews',
          ),
      })
      .describe(
        'Task 98: counted over all of the visits the caller may see (the same as `visits`, without the limit of 100)',
      ),
    products: z
      .strictObject({
        purchases: z
          .array(
            z.strictObject({
              appointmentId: z.string().nullable().describe('null = sold over the counter'),
              start: z
                .string()
                .describe('Start of the visit the product was sold at, or the time of the sale'),
              name: z.string().describe('The product name at the time of the sale'),
              quantity: z.number().int(),
              totalGrosze: z
                .number()
                .int()
                .describe('Quantity × the price at the time of the sale'),
              currency: z.string(),
            }),
          )
          .describe('Latest visit first, at most 50'),
        totals: z
          .array(
            z.strictObject({
              currency: z.string(),
              amountGrosze: z.number().int(),
              quantity: z.number().int(),
            }),
          )
          .describe('Everything the client bought, per currency (no limit)'),
      })
      .describe(
        'Task 424: "Kupione produkty" — products the client bought at the visits the caller may see (the same visits as `visits`) and over the counter',
      ),
  }),
);
export type CustomerDetailResponse = z.infer<typeof customerDetailSchema>;

export const timeBlockSchema = responseSchema(
  'TimeBlock',
  z.strictObject({
    id: z.string(),
    locationId: z.string(),
    staffId: z.string().nullable().describe('null = the whole location'),
    start: z.string(),
    end: z.string(),
    date: z.string().describe('Location-local start date, YYYY-MM-DD'),
    time: z.string().describe('Location-local start time, HH:MM'),
    reason: z.string().nullable(),
    seriesId: z.string().nullable().describe('Blocks made together as "every week"; null = single'),
    version: z.number().int(),
    deleted: z.boolean(),
    updatedAt: z.string(),
  }),
);
export type TimeBlockResponse = z.infer<typeof timeBlockSchema>;

export const timeBlockListSchema = responseSchema('TimeBlockList', z.array(timeBlockSchema));

export const timeBlockSeriesSchema = responseSchema(
  'TimeBlockSeries',
  z.strictObject({
    seriesId: z.string(),
    items: z.array(timeBlockSchema),
    skippedDates: z
      .array(z.string())
      .describe('Location-local dates left free because appointments were already there'),
  }),
);
export type TimeBlockSeriesResponse = z.infer<typeof timeBlockSeriesSchema>;

const calendarStaffSchema = z.strictObject({
  id: z.string(),
  displayName: z.string(),
  days: z
    .array(
      z.strictObject({
        date: z.string(),
        intervals: z.array(z.strictObject({ start: z.string(), end: z.string() })),
      }),
    )
    .describe('Working hours per local date (special days already applied). Empty = day off'),
});
export type CalendarStaff = z.infer<typeof calendarStaffSchema>;

export const calendarSchema = responseSchema(
  'Calendar',
  z.strictObject({
    location: z.strictObject({
      id: z.string(),
      name: z.string(),
      timezone: z.string(),
      currency: z.string().describe('ISO 4217; prices are in hundredths of it'),
      slotStepMinutes: z.number().int(),
    }),
    from: z.string(),
    to: z.string(),
    reminder: z
      .strictObject({
        date: z.string(),
        staffId: z.string(),
        locked: z.boolean(),
        canSnooze: z.boolean(),
        end: z.string(),
        visits: z.number().int(),
        missing: z.number().int(),
        today: z.string().optional(),
        schedule: z.array(z.strictObject({ time: z.string(), customer: z.string() })).optional(),
      })
      .optional(),
    settle: z
      .strictObject({
        date: z.string(),
        staffId: z.string(),
        required: z.boolean().describe('The window cannot be closed'),
        missing: z.number().int().describe('Visits not marked yet'),
        missingGrosze: z.number().int().describe('What these visits come to'),
      })
      .optional()
      .describe('A shift that is over and that this specialist has not settled yet'),
    pickupTimes: z.array(z.string()).optional(),
    staff: z.array(calendarStaffSchema),
    linkedBusy: z
      .array(z.strictObject({ staffId: z.string(), start: z.string(), end: z.string() }))
      .optional()
      .describe('Read-only busy times for local staff, without details from the other branch'),
    timeOff: z.array(
      z.strictObject({
        id: z.string(),
        staffId: z.string(),
        start: z.string(),
        end: z.string(),
        note: z.string().nullable(),
      }),
    ),
    appointments: z.array(appointmentSchema),
    blocks: z.array(timeBlockSchema),
  }),
);
export type CalendarResponse = z.infer<typeof calendarSchema>;

export const visitCouponsSchema = responseSchema(
  'VisitCoupons',
  z.strictObject({
    tier: z
      .strictObject({
        name: z.string(),
        discountPercent: z.number().int(),
        discountGrosze: z
          .number()
          .int()
          .nullable()
          .describe(
            'What it takes off (applied) or would take off this visit; null when prices are hidden or it cannot be used',
          ),
        applied: z.boolean().describe('Already used on this visit'),
        problem: z
          .enum(['NOT_COMBINABLE', 'NO_DISCOUNT'])
          .nullable()
          .describe('Why it cannot be used on this visit; null = it can'),
      })
      .nullable()
      .describe(
        "The client's tier discount in this salon (task 10e); null when the client has no tier with a discount",
      ),
    applied: z.array(
      z.strictObject({
        ...visitCouponFields,
        discountGrosze: z.number().int().nullable().describe('null when prices are hidden'),
      }),
    ),
    available: z
      .array(
        z.strictObject({
          ...visitCouponFields,
          expiresAt: z.string().nullable(),
          discountGrosze: z
            .number()
            .int()
            .nullable()
            .describe('What it would take off this visit; null when prices are hidden'),
          problem: z
            .enum(['EXPIRED', 'NOT_FOR_SERVICE', 'NOT_COMBINABLE', 'NO_DISCOUNT'])
            .nullable()
            .describe('Why it cannot be used on this visit; null = it can'),
        }),
      )
      .describe("The client's unused coupons in this salon"),
  }),
);
export type VisitCouponsResponse = z.infer<typeof visitCouponsSchema>;
