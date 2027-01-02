import { z } from 'zod';
import { paymentMethodSchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';
import { commissionBaseSchema } from '../common/system.responses';
import { salesTaxCollectedSchema } from './sales-tax';

const money = (what: string) =>
  z.number().int().describe(`${what}, in hundredths of the salon currency`);

const counts = {
  completed: z.number().int().describe('Visits that took place ("came")'),
  noShow: z.number().int().describe('"Did not come"'),
  revenueGrosze: money('What paid visits brought (price minus discounts)'),
  paid: z.number().int().describe('Visits marked as paid'),
  cancelledByClient: z.number().int().describe('Task 219: visits the client cancelled'),
  cancelledBySalon: z.number().int().describe('Task 219: visits the salon cancelled'),
};

const rankedService = z.strictObject({
  id: z.string(),
  name: z.string(),
  completed: z.number().int().describe('Visits that took place'),
  revenueGrosze: money('What paid visits brought (price minus discounts)'),
});

/** Task 14: what the salon earned and how its visits went in a period. */
export const salonReportSchema = responseSchema(
  'SalonReport',
  z.strictObject({
    location: z.strictObject({
      id: z.string(),
      name: z.string(),
      timezone: z.string(),
      currency: z.string(),
    }),
    from: z.string(),
    to: z.string(),
    scope: z
      .enum(['location', 'own'])
      .describe('location = the whole salon; own = only the visits of the signed-in specialist'),
    paymentCorrections: z
      .array(
        z.strictObject({
          id: z.string(),
          appointmentId: z.string(),
          recordedAt: z.string(),
          actorName: z.string(),
          reason: z.string(),
          amountGrosze: money('Refund (negative) or subsequent payment, excluding tips'),
        }),
      )
      .optional()
      .describe('Owners only: corrections posted in this period for older visits'),
    totals: z.strictObject({
      visits: z.number().int().describe('Every booked visit in the period, cancelled ones too'),
      upcoming: z.number().int().describe('Booked and not marked yet'),
      ...counts,
      cancelledByClient: z.number().int(),
      cancelledBySalon: z.number().int(),
      online: z.number().int().describe('Visits the clients booked themselves (not cancelled)'),
      discountGrosze: money('Discounts on paid visits'),
      averageTicketGrosze: money('Average paid visit; 0 when none'),
      clients: z.number().int().describe('Different clients with a visit that took place'),
      newClients: z
        .number()
        .int()
        .describe('Clients whose first visit at this salon that took place is in the period'),
    }),
    staff: z
      .array(
        z.strictObject({
          id: z.string(),
          displayName: z.string(),
          ...counts,
          commissionPercent: z
            .number()
            .nullable()
            .describe(
              'Task 373: the specialist\'s "Prowizja" (e.g. 45.5); null = not set, or no single percent gives commissionGrosze (steps by monthly revenue)',
            ),
          commissionGrosze: money(
            'Task 373: revenue × commission, rounded to whole hundredths; tips not included',
          ).nullable(),
        }),
      )
      .describe('Specialists with a visit or product sale in the period, by revenue'),
    services: z
      .array(z.strictObject({ id: z.string(), name: z.string(), ...counts }))
      .describe('Services with any visit in the period, by revenue'),
    categories: z
      .array(
        z.strictObject({
          id: z.string().nullable().describe('null = services without a category'),
          name: z.string().nullable().describe('null = services without a category'),
          ...counts,
        }),
      )
      .describe(
        'Task 256: the same by price-list category ("Kategorie usług"), by revenue; empty when no service of the period has a category',
      ),
    days: z
      .array(
        z.strictObject({
          date: z.string(),
          completed: z.number().int(),
          revenueGrosze: money('Paid that day'),
        }),
      )
      .describe('Every day of the period, in the salon time zone'),
    bonusPayment: z
      .strictObject({
        method: z.literal('bonusy'),
        paid: z.number().int(),
        serviceGrosze: z.number().int(),
        productsGrosze: z.number().int(),
      })
      .optional(),
    cashOnDeliveryGrosze: money(
      'Courier collections for delivered orders, including shipping',
    ).optional(),
    salesTax: salesTaxCollectedSchema.optional(),
    counterSales: z
      .strictObject({
        sales: z.number().int(),
        totalGrosze: money('Products sold over the counter; also in `products`'),
        payments: z.array(
          z.strictObject({
            method: z.enum([...paymentMethodSchema.options, 'voucher']),
            amountGrosze: money('Paid this way'),
          }),
        ),
      })
      .optional()
      .describe('Products sold without a visit or an order; left out when there were none'),
    payments: z
      .array(
        z.strictObject({
          method: z
            .enum([...paymentMethodSchema.options, 'unknown'])
            .describe('How the client paid; unknown = the staff did not say'),
          paid: z.number().int().describe('Paid visits of the period'),
          revenueGrosze: money('What they brought (price minus discounts)'),
        }),
      )
      .describe(
        'Task 227: paid visits by payment method ("Sposoby płatności"), most money first, unknown last',
      ),
    tips: z
      .strictObject({
        totalGrosze: money('Tips clients left on the visits of the period that took place'),
        visits: z.number().int().describe('Visits with a tip'),
        staff: z
          .array(
            z.strictObject({
              id: z.string(),
              displayName: z.string(),
              tipsGrosze: money('Tips on the visits of this specialist'),
              visits: z.number().int(),
            }),
          )
          .describe('Specialists with a tip in the period, most first'),
      })
      .describe('Task 229: "Napiwki" — noted by the staff; not part of the revenue'),
    products: z
      .strictObject({
        totalGrosze: money('Products sold at visits or through the shop in the period'),
        quantity: z.number().int().describe('Pieces sold'),
        items: z
          .array(
            z.strictObject({
              name: z.string(),
              quantity: z.number().int(),
              totalGrosze: money('What this product brought'),
              marginGrosze: money(
                'Sale price (without VAT when the salon pays it) minus purchase price of the pieces whose purchase price was known (task 449)',
              )
                .nullable()
                .describe(
                  'null when no piece had a purchase price, and always in a specialist’s own report',
                ),
            }),
          )
          .describe('By product name, most money first'),
        staff: z
          .array(
            z.strictObject({
              id: z.string(),
              displayName: z.string(),
              quantity: z.number().int(),
              totalGrosze: money('Products credited to this specialist'),
            }),
          )
          .describe('By credited specialist, most money first'),
        margin: z
          .strictObject({
            quantity: z.number().int().describe('Pieces sold with a known purchase price'),
            salesGrosze: money('What these pieces brought, without VAT when the salon pays it'),
            costGrosze: money('What the salon paid for them (without VAT when the salon pays it)'),
            marginGrosze: money('salesGrosze − costGrosze'),
            withoutVat: z
              .boolean()
              .optional()
              .describe('true when VAT was taken off these sales; left out otherwise'),
          })
          .nullable()
          .describe(
            'Task 449: "Marża" — only pieces whose purchase price was written when sold; null when none, and always in a specialist’s own report',
          ),
        suppliers: z
          .array(
            z.strictObject({
              supplier: z
                .string()
                .nullable()
                .describe(
                  'The product’s "Dostawca" today; null — products without one or removed from the list',
                ),
              quantity: z.number().int(),
              totalGrosze: money('What these products brought'),
              marginGrosze: money(
                'Sale price (without VAT when the salon pays it) minus purchase price of the pieces whose purchase price was known',
              )
                .nullable()
                .describe('null when no piece had a purchase price'),
            }),
          )
          .describe(
            'Task 471: the same sales by supplier (any letter case), most money first, those without a supplier last; empty in a specialist’s own report',
          ),
      })
      .describe('Task 394: "Sprzedaż produktów" — not part of the visit revenue'),
    writeOffs: z
      .strictObject({
        quantity: z.number().int().describe('Pieces written off in the period'),
        valueGrosze: money('Their worth at today’s sale prices'),
        items: z
          .array(
            z.strictObject({
              name: z.string(),
              quantity: z.number().int(),
              valueGrosze: money('Pieces × today’s price'),
            }),
          )
          .describe('By product, most pieces first'),
      })
      .describe(
        'Task 446: "Odpisy z magazynu" — pieces used in the salon, damaged or lost; for the whole salon only (empty in a specialist’s own report)',
      ),
    deliveries: z
      .strictObject({
        quantity: z.number().int().describe('Pieces received with "Dostawa" in the period'),
        costGrosze: money('Their cost at today’s purchase prices')
          .nullable()
          .describe('null when no delivered product has a purchase price'),
        items: z
          .array(
            z.strictObject({
              name: z.string(),
              quantity: z.number().int(),
              costGrosze: money('Pieces × today’s purchase price')
                .nullable()
                .describe('null when the product has no purchase price'),
            }),
          )
          .describe('By product, most pieces first'),
        suppliers: z
          .array(
            z.strictObject({
              supplier: z
                .string()
                .nullable()
                .describe('The product’s "Dostawca" today; null — products without one'),
              quantity: z.number().int(),
              costGrosze: money('Pieces × today’s purchase price')
                .nullable()
                .describe('null when none of these products has a purchase price'),
            }),
          )
          .describe(
            'Task 467: the same pieces by supplier (any letter case), most pieces first, those without a supplier last',
          ),
      })
      .describe(
        'Task 452: "Dostawy na magazyn" — pieces that arrived from suppliers; for the whole salon only (empty in a specialist’s own report)',
      ),
    stocktakes: z
      .strictObject({
        missingQuantity: z.number().int().describe('Pieces fewer on the shelf than written'),
        missingGrosze: money('Their worth at today’s sale prices'),
        extraQuantity: z.number().int().describe('Pieces more on the shelf than written'),
        extraGrosze: money('Their worth at today’s sale prices'),
        items: z
          .array(
            z.strictObject({
              name: z.string(),
              missing: z.number().int().describe('Pieces missing'),
              extra: z.number().int().describe('Pieces extra'),
              missingGrosze: money('Missing pieces × today’s price'),
              extraGrosze: money('Extra pieces × today’s price'),
            }),
          )
          .describe('By product, most pieces first'),
      })
      .describe(
        'Task 459: "Różnice inwentaryzacji" — what the stocktakes of the period found missing or extra; for the whole salon only (empty in a specialist’s own report)',
      ),
    idleProducts: z
      .strictObject({
        quantity: z.number().int().describe('Pieces on the shelf now of the products not sold'),
        valueGrosze: money('Their worth at today’s sale prices'),
        items: z
          .array(
            z.strictObject({
              name: z.string(),
              stock: z.number().int().describe('Pieces on the shelf now'),
              valueGrosze: money('Pieces × today’s price'),
              lastSoldOn: z
                .string()
                .nullable()
                .describe(
                  'Day of the last visit it was sold at, before the period; null = never sold',
                ),
            }),
          )
          .describe('By product, most money first'),
      })
      .describe(
        'Task 460: "Leżą bez sprzedaży" — counted products with pieces on the shelf that were not sold at any visit of the period; for the whole salon only (empty in a specialist’s own report)',
      ),
    giftVouchers: z
      .strictObject({
        sold: z.number().int().describe('Vouchers sold in the period (not cancelled)'),
        soldGrosze: money('What they were worth'),
        payments: z
          .number()
          .int()
          .describe('Payments taken with vouchers in the period, without a rest given in cash'),
        paidGrosze: money('What was paid with vouchers in the period'),
        activeBalanceGrosze: money('What is left today on the vouchers that may still be used'),
        soldByPayment: z
          .array(
            z.strictObject({
              method: z
                .enum([...paymentMethodSchema.options, 'unknown'])
                .describe('How the client paid for the voucher; unknown = the staff did not say'),
              sold: z.number().int().describe('Vouchers sold in the period paid this way'),
              soldGrosze: money('What they were worth'),
            }),
          )
          .describe(
            'Task 551: the vouchers sold in the period by how the client paid, most money first, unknown last',
          ),
        expired: z
          .number()
          .int()
          .describe(
            'Task 551: vouchers (not cancelled) whose last day fell in the period and has passed, with money left on them',
          ),
        expiredGrosze: money('Task 551: what was left on them ("Przepadło")'),
      })
      .describe(
        'Task 493: "Bony podarunkowe" — sold and paid with in the period, what is left today; for the whole salon only (zeros in a specialist’s own report)',
      ),
    tillCloses: z
      .strictObject({
        days: z
          .array(
            z.strictObject({
              date: z.string(),
              expectedCashGrosze: money('What should have been in the till when it was counted'),
              countedCashGrosze: money('The cash counted in the till'),
              differenceGrosze: z.number().int().describe('Counted minus expected'),
              cashInGrosze: money('Task 237: cash put into the till that day (now)'),
              cashOutGrosze: money('Task 237: cash taken out of the till that day (now)'),
              nonCashGrosze: money(
                'Task 553: what that day brought not in cash — card, BLIK, transfer, other (visits and gift vouchers sold, task 552), now',
              ),
            }),
          )
          .describe('Days of the period whose till was counted, oldest first'),
        differenceGrosze: z
          .number()
          .int()
          .describe('All the differences of the period added up (below zero — cash missing)'),
      })
      .describe(
        'Task 233: "Zamknięcia kasy" (task 232) in the period; empty in a specialist\'s own report',
      ),
    weekdays: z
      .array(
        z.strictObject({
          weekday: z.number().int().describe('1 = Monday … 7 = Sunday'),
          completed: z.number().int(),
          noShow: z.number().int(),
          revenueGrosze: money('Paid on these weekdays'),
        }),
      )
      .describe('Monday to Sunday: which days of the week are busy and which are weak'),
    previous: z
      .strictObject({
        from: z.string(),
        to: z.string(),
        completed: z.number().int(),
        noShow: z.number().int(),
        paid: z.number().int(),
        revenueGrosze: money('What paid visits brought'),
        averageTicketGrosze: money('Average paid visit; 0 when none'),
        clients: z.number().int(),
      })
      .describe('The same number of days just before the period, to compare with'),
    occupancy: z
      .strictObject({
        workMinutes: z
          .number()
          .int()
          .describe('Working time by the schedule, minus vacations and blocked time'),
        bookedMinutes: z
          .number()
          .int()
          .describe('Part of the working time taken by visits that were not cancelled'),
        percent: z.number().int().describe('bookedMinutes of workMinutes, 0–100'),
        revenuePerHourGrosze: z
          .number()
          .int()
          .nullable()
          .describe(
            'Task 299: revenue of the period for one hour of working time ("na godzinę pracy"), in hundredths; null without working time',
          ),
        staff: z
          .array(
            z.strictObject({
              id: z.string(),
              displayName: z.string(),
              workMinutes: z.number().int(),
              bookedMinutes: z.number().int(),
              percent: z.number().int(),
              revenuePerHourGrosze: z
                .number()
                .int()
                .nullable()
                .describe('Task 299: revenue of this specialist for one hour of her working time'),
            }),
          )
          .describe('Specialists with working time or visits in the period, busiest first'),
      })
      .describe('Task 141: how busy the specialists were ("Obłożenie")'),
    ratings: z
      .strictObject({
        reviews: z.number().int().describe('Reviews clients left for visits of the period'),
        average: z
          .number()
          .nullable()
          .describe('Average stars (1–5, one decimal); null when there are no reviews'),
        stars: z
          .array(z.number().int())
          .length(5)
          .describe('How many reviews gave 1, 2, 3, 4 and 5 stars'),
        staff: z
          .array(
            z.strictObject({
              id: z.string(),
              displayName: z.string(),
              reviews: z.number().int(),
              average: z.number().describe('Average stars, one decimal'),
            }),
          )
          .describe('Specialists with reviews in the period, best rated first'),
        services: z
          .array(
            z.strictObject({
              id: z.string(),
              name: z.string(),
              reviews: z.number().int(),
              average: z.number().describe('Average stars, one decimal'),
            }),
          )
          .describe('Task 421: services with reviews in the period, best rated first'),
      })
      .describe('Task 213: how clients rated the visits of the period ("Oceny")'),
    rebooking: z
      .strictObject({
        clients: z.number().int().describe('Different clients with a visit that took place'),
        rebooked: z
          .number()
          .int()
          .describe(
            'Of them, clients with a later visit (booked, came or did not come) after their last visit of the period',
          ),
        percent: z.number().int().describe('rebooked of clients, 0–100'),
        staff: z
          .array(
            z.strictObject({
              id: z.string(),
              displayName: z.string(),
              clients: z.number().int(),
              rebooked: z.number().int(),
              percent: z.number().int(),
            }),
          )
          .describe(
            "By the specialist of the client's last visit of the period, most clients first",
          ),
      })
      .describe(
        'Task 218: how many clients of the period booked their next visit ("Kolejna wizyta")',
      ),
    topClients: z
      .array(
        z.strictObject({
          id: z.string(),
          name: z.string(),
          completed: z.number().int().describe('Visits that took place in the period'),
          revenueGrosze: money('What their paid visits brought'),
        }),
      )
      .describe(
        "Task 215: up to 10 clients who brought the most in the period (names only, no contacts); empty in a specialist's own report",
      ),
    leadTime: z
      .strictObject({
        visits: z
          .number()
          .int()
          .describe(
            'Visits of the period that were not cancelled and were booked before they began',
          ),
        medianDays: z
          .number()
          .int()
          .nullable()
          .describe(
            'Typical days between the booking and the visit (salon dates); null without visits',
          ),
        buckets: z
          .array(
            z.strictObject({
              key: z.enum(['sameDay', 'nextDay', 'week', 'twoWeeks', 'later']),
              visits: z.number().int(),
              online: z.number().int().describe('Of them booked online by the client'),
            }),
          )
          .describe('Same day, next day, 2–7 days, 8–14 days, later — always all five'),
      })
      .describe(
        'Task 260: "Z jakim wyprzedzeniem rezerwują" — how far ahead visits are booked; entries made after the visit began do not count',
      ),
    cancelNotice: z
      .strictObject({
        cancelled: z
          .number()
          .int()
          .describe('Visits of the period the client cancelled (with a cancellation time)'),
        buckets: z
          .array(
            z.strictObject({
              key: z.enum(['twoHours', 'day', 'threeDays', 'later']),
              cancelled: z.number().int(),
            }),
          )
          .describe(
            'Under 2 hours before the visit (or after its start), 2–24 hours, 1–3 days, earlier — always all four',
          ),
      })
      .describe(
        'Task 294: "Kiedy klienci odwołują" — how long before the visit clients cancelled; cancellations by the salon do not count',
      ),
    discounts: z
      .strictObject({
        totalGrosze: money('All the discounts on the paid visits of the period'),
        visits: z.number().int().describe('Paid visits with any discount'),
        kinds: z
          .array(
            z.strictObject({
              key: z.enum(['coupon', 'tier', 'happyHours']),
              visits: z.number().int().describe('Paid visits with this discount'),
              grosze: money('What this discount took off'),
            }),
          )
          .describe("Loyalty coupons, the client's tier discount, happy hours — always all three"),
      })
      .describe(
        'Task 304: "Rabaty" — what the salon gave away on the paid visits of the period, by kind; the revenue is already after them',
      ),
    unbookedServices: z
      .array(
        z.strictObject({
          id: z.string(),
          name: z.string(),
          categoryName: z.string().nullable().describe('null = no category'),
          priceGrosze: money('The price on the price list'),
        }),
      )
      .describe(
        'Task 259: "Usługi bez wizyt" — bookable services nobody booked in the period (cancelled visits do not count), in price-list order; empty in a specialist\'s own report',
      ),
    busyHours: z
      .array(
        z.strictObject({
          weekday: z.number().int().describe('1 = Monday … 7 = Sunday'),
          hour: z.number().int().describe('Hour the visit starts at, 0–23, in the salon time zone'),
          visits: z.number().int().describe('Visits that were not cancelled'),
        }),
      )
      .describe('Task 216: "Godziny szczytu" — when visits start, only hours with visits'),
    marketing: z
      .strictObject({
        clients: z.number().int().describe('Different clients with a visit that took place'),
        consented: z
          .number()
          .int()
          .describe('Of them, clients whose latest answer about the salon messages is "yes"'),
        percent: z.number().int().describe('consented of clients, 0–100'),
        newInPeriod: z
          .number()
          .int()
          .describe('Of the consented, clients who said "yes" for the first time in the period'),
        unsubscribed: z
          .number()
          .int()
          .describe('Clients who once said "yes" and later "no" (for example, the email link)'),
      })
      .describe(
        'Task 244: "Zgody na wiadomości" — counts only; all zeros in a specialist\'s own report',
      ),
    newcomers: z
      .strictObject({
        clients: z
          .number()
          .int()
          .describe(
            'New clients: their first visit at this salon that took place is in the period',
          ),
        returned: z
          .number()
          .int()
          .describe('Of them, clients who came again on a later day (any specialist)'),
        booked: z
          .number()
          .int()
          .describe('Of the rest, clients with a visit booked for a later day'),
        percent: z.number().int().describe('returned plus booked of clients, 0–100'),
        staff: z
          .array(
            z.strictObject({
              id: z.string(),
              displayName: z.string(),
              clients: z.number().int(),
              returned: z.number().int(),
              booked: z.number().int(),
            }),
          )
          .describe("By the specialist of the client's first visit, most clients first"),
      })
      .describe('Task 246: "Nowi klienci — czy wrócili" — counts only, no names'),
    returnInterval: z
      .strictObject({
        intervals: z
          .number()
          .int()
          .describe(
            'Returns in the period: a visit that took place after an earlier one of the same client on another day',
          ),
        averageDays: z.number().int().describe('Average days between the two visits; 0 when none'),
        medianDays: z
          .number()
          .int()
          .describe('The typical (median) days between them; 0 when none'),
        staff: z
          .array(
            z.strictObject({
              id: z.string(),
              displayName: z.string(),
              intervals: z.number().int(),
              averageDays: z.number().int(),
              medianDays: z.number().int(),
            }),
          )
          .describe('By the specialist of the later visit, most returns first'),
      })
      .describe('Task 247: "Co ile dni wracają klienci" — counts only, no names'),
    overdueClients: z
      .number()
      .int()
      .describe(
        'Task 263: regular clients of this salon (three visits or more) past their usual break with nothing booked, as of now whatever the period; 0 in a specialist own report',
      ),
    noShowClients: z
      .number()
      .int()
      .describe(
        'Task 265: clients of this salon who did not come (no-show) at least once in the last 365 days, as of now whatever the period; 0 in a specialist own report',
      ),
    onceClients: z
      .number()
      .int()
      .describe(
        'Task 271: clients of this salon who came once (one day with visits that took place, 30–365 days ago) with nothing booked ahead, as of now whatever the period; 0 in a specialist own report',
      ),
    channels: z
      .strictObject({
        online: z.number().int().describe('Visits of the period the clients booked online'),
        items: z
          .array(
            z.strictObject({
              key: z
                .string()
                .describe(
                  '"qr", "embed", "app", "catalogue", "web", a utm_source such as "instagram", or "unknown" for older visits',
                ),
              visits: z.number().int(),
              completed: z.number().int().describe('Of them, visits that took place'),
              cancelled: z.number().int().describe('Of them, cancelled visits'),
              newClients: z
                .number()
                .int()
                .describe('Of them, visits of clients whose first visit of the salon this was'),
            }),
          )
          .describe('Most visits first; only channels with visits'),
        qrStaff: z
          .array(
            z.strictObject({
              id: z.string(),
              name: z.string(),
              visits: z.number().int(),
            }),
          )
          .describe(
            "Task Q2: visits booked from the QR code of each specialist (the salon's own code is not here), most first",
          ),
      })
      .describe(
        'Task Q2: "Skąd przyszli" — where the online bookings of the period came from (QR codes, the button on the salon site, the client app, the catalogue, links)',
      ),
    granularity: z
      .enum(['day', 'month'])
      .describe('RP (08.12): the step of `series`, as asked with ?granularity= (default day)'),
    series: z
      .array(
        z.strictObject({
          key: z.string().describe('"2026-12-08" for a day, "2026-12" for a month'),
          from: z.string().describe('First day of the point inside the period'),
          to: z.string().describe('Last day of the point inside the period'),
          completed: z.number().int().describe('Visits that took place'),
          revenueGrosze: money('What paid visits brought (price minus discounts)'),
        }),
      )
      .describe(
        'RP (08.12): the period by day or by calendar month (a year → 12 points; a month cut by the period counts only its days in the period)',
      ),
    amounts: z.strictObject({
      turnoverGrosze: money(
        'Paid services after discounts and products sold, excluding delivery and tips',
      ),
      commissionsGrosze: money('Service and product commissions for the visible specialists'),
      tipsDueGrosze: money('Tips still due, excluding cash and tips already handed over'),
      payoutGrosze: money('Commissions plus tips still due'),
    }),
    ownerEarningsGrosze: money(
      'RP (08.12): "Zarobek właściciela" = revenue of paid visits − commissions of the specialists + products sold − commissions on products (owner 08.12.2026; 0 until set); tips go to the specialists and are not in it',
    )
      .nullable()
      .describe('null in a specialist’s own report'),
    payouts: z
      .array(
        z.strictObject({
          staffId: z.string(),
          name: z.string(),
          servicesCount: z.number().int().describe('Visits that took place'),
          revenueGrosze: money('What their paid visits brought (price minus discounts)'),
          commissionPercent: z
            .number()
            .nullable()
            .describe(
              'null = not set, or no single percent gives commissionGrosze (steps by monthly revenue)',
            ),
          commissionBase: commissionBaseSchema,
          commissionGrosze: money(
            'revenue × commission, rounded once to whole hundredths for the period; 0 when not set',
          ),
          productsGrosze: money('Owner 08.12.2026: products credited to them in the period'),
          productCommissionPercent: z
            .number()
            .nullable()
            .describe('Product commission in percent, 0 = none, null = sales at different rates'),
          productCommissionBase: commissionBaseSchema,
          productCommissionGrosze: money(
            'Sum of product commissions rounded to whole hundredths for each local month',
          ),
          tipsGrosze: money('Tips still due to the specialist'),
          payoutGrosze: money('"Do wypłaty" = commission + product commission + tips still due'),
        }),
      )
      .describe(
        'RP (08.12): "Wypłaty dla zespołu" — each specialist with a visit or sale in the period, in the order of `staff`; only the own row in a specialist’s own report',
      ),
    servicesRanking: z
      .strictObject({
        best: z
          .array(rankedService)
          .describe('Up to 5 services with the most visits that took place (then revenue)'),
        worst: z
          .array(rankedService)
          .describe(
            'Up to 5 services with at least one visit that took place and the fewest of them (then revenue), not repeated from best',
          ),
        unsold: z
          .array(
            z.strictObject({
              id: z.string(),
              name: z.string(),
              categoryName: z.string().nullable(),
              priceGrosze: money('The price on the price list'),
            }),
          )
          .describe(
            'Bookable services (active, added before the period ended) with no visit that took place; empty in a specialist’s own report',
          ),
      })
      .describe('RP (08.12): "Najlepsze / Najsłabsze usługi"'),
  }),
);

export type SalonReport = z.infer<typeof salonReportSchema>;

const tillMovementView = z.strictObject({
  id: z.string(),
  voucherRefund: z
    .literal(true)
    .optional()
    .describe('Automatic payout of a cancelled gift voucher balance'),
  tipAppointmentId: z.string().optional(),
  tipStaffName: z.string().optional(),
  voucherCode: z
    .string()
    .optional()
    .describe(
      'USA: the rest of this gift voucher given in cash ("out") or put back ("in"); it is undone at the voucher, not here',
    ),
  kind: z.enum(['in', 'out']),
  amountGrosze: money('The amount put in or taken out'),
  note: z.string().describe('Why (e.g. "change for the day", "towels")'),
  createdByName: z.string(),
  createdAt: z.string(),
});

const tillCountView = z.strictObject({
  fiscal: z
    .strictObject({
      totalGrosze: z.number().int(),
      servicesGrosze: z.number().int().optional(),
      productsGrosze: z.number().int().optional(),
    })
    .optional(),
  countedCashGrosze: money('The cash counted in the till'),
  expectedCashGrosze: money('What should have been in the till when it was counted'),
  differenceGrosze: z
    .number()
    .int()
    .describe('Counted minus expected: below zero — cash is missing, above — too much'),
  note: z.string().nullable(),
  nonCashChecked: z
    .boolean()
    .describe(
      'Task 554: "Sprawdzono z terminalem i kontem" — the payments not in cash were checked at the close',
    ),
  closedByName: z.string(),
  closedAt: z.string(),
});

export const tillHistorySchema = responseSchema(
  'TillHistory',
  z.strictObject({
    date: z.string(),
    currency: z.string(),
    closes: z
      .array(z.strictObject({ before: tillCountView.nullable(), after: tillCountView }))
      .describe('Oldest first. The first known count has no predecessor.'),
    removedMovements: z
      .array(
        z.strictObject({
          before: tillMovementView,
          after: z.null(),
          removedByName: z.string(),
          removedAt: z.string(),
        }),
      )
      .describe('Oldest removal first. These movements no longer affect the drawer.'),
  }),
);
export type TillHistoryResponse = z.infer<typeof tillHistorySchema>;

/** Task 232: the day's till — what the cash visits should have brought and what was counted. */
export const tillCloseSchema = responseSchema(
  'TillClose',
  z.strictObject({
    controlled: z
      .boolean()
      .optional()
      .describe('"Licz gotówkę" is on: closing needs all shifts settled and the fiscal report'),
    date: z.string(),
    currency: z.string(),
    expectedCashGrosze: money(
      'Cash from visits, counter sales, pickups and gift vouchers received on the local payment day, plus deposits minus payouts',
    ),
    visitsCashGrosze: money(
      'Cash received that day for visits and products, including counter sales and pickups, excluding vouchers',
    ),
    salesTaxCashGrosze: money(
      'Sales tax (USA) taken in cash: the part of visitsCashGrosze that is neither services nor products',
    ).optional(),
    counterSalesCashGrosze: money(
      'The part of visitsCashGrosze and visitsProductsGrosze sold over the counter',
    ).optional(),
    visitsVoucherGrosze: money(
      'Task 546: the part of the cash visits paid with gift vouchers — not in the till (the salon took that money when it sold the voucher)',
    ),
    visitsProductsGrosze: money(
      'Products in visitsCashGrosze, including counter sales and pickups',
    ),
    vouchersCashGrosze: money(
      'Cash received for gift vouchers sold that day. Refunds are separate cash payouts.',
    ),
    bonusesGrosze: z
      .number()
      .int()
      .optional()
      .describe('Services and products paid with salon bonuses, excluded from the cash drawer'),
    otherPayments: z
      .array(
        z.strictObject({
          method: z.enum(['card', 'blik', 'transfer', 'other']),
          visits: z.number().int().describe('Completed visits paid this way on this day'),
          visitsGrosze: money(
            'What those visits brought (price minus discounts minus what was paid with gift vouchers, plus — task 615 — the products sold at them)',
          ),
          productsGrosze: money('Products paid for this way, including counter sales and pickups'),
          counterSalesGrosze: money(
            'Sold over the counter; in productsGrosze and totalGrosze, not in visitsGrosze',
          ).optional(),
          cashOnDeliveryGrosze: money('Collected by couriers, including shipping').optional(),
          salesTaxGrosze: money(
            'Sales tax (USA) paid this way; in totalGrosze, and in visitsGrosze what came from the visits',
          ).optional(),
          vouchers: z.number().int().describe('Gift vouchers sold that day paid this way'),
          vouchersGrosze: money('Voucher receipts minus balances refunded that day'),
          totalGrosze: money('Visits, counter sales, orders and net voucher payments'),
        }),
      )
      .describe(
        'Task 552: what the day brought not in cash — card, BLIK, transfer, other — to check with the card terminal and the bank; only ways with money, in that order',
      ),
    cashInGrosze: money('Task 236: cash put into the till that day'),
    cashOutGrosze: money('Task 236: cash taken out of the till that day'),
    movements: z
      .array(tillMovementView)
      .describe('Task 236: cash put in or taken out that day, oldest first'),
    close: tillCountView.nullable().describe('null — the till of that day was not counted yet'),
    unclosedDay: z
      .string()
      .nullable()
      .describe(
        'Task 239: the latest earlier day (up to 14 days back) on which the till had cash — visits paid in cash, cash put in or taken out — when its till was not counted; null when it was or there was none',
      ),
  }),
);

export type TillCloseResponse = z.infer<typeof tillCloseSchema>;

const staffRates = z.strictObject({
  staffId: z.string(),
  displayName: z.string(),
  active: z.boolean().describe('false = does not take clients (still listed)'),
  commissionPercent: z
    .number()
    .nullable()
    .describe('0–100 in steps of 0.1; null = not set (no commission in the report)'),
  productCommissionPercent: z
    .number()
    .describe(
      'Owner 08.12.2026: % of the products sold at their visits, 0–100 in steps of 0.1; 0 = none',
    ),
});

/** Task 373: "Prowizje" — the share of what paid visits brought that each specialist gets. */
export const staffCommissionsSchema = responseSchema(
  'StaffCommissions',
  z.strictObject({
    staff: z.array(staffRates).describe("Every specialist of the location, in the salon's order"),
  }),
);
export type StaffCommissionsResponse = z.infer<typeof staffCommissionsSchema>;

const tenderMethod = z.union([paymentMethodSchema, z.enum(['unknown', 'voucher', 'bonus'])]);

export const daySummarySchema = responseSchema(
  'DaySummary',
  z.strictObject({
    date: z.string(),
    scope: z.enum(['location', 'own']),
    staff: z.array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        services: z.array(
          z.strictObject({
            id: z.string(),
            name: z.string(),
            quantity: z.number().int(),
            amountGrosze: money('Service after discounts'),
          }),
        ),
        productsQuantity: z.number().int(),
        productsGrosze: money('Products sold'),
        tipsGrosze: money('Tips'),
        totalGrosze: money('Visit receipts excluding tips, vouchers and bonuses'),
        commissionPercent: z
          .number()
          .nullable()
          .describe('RP (08.12): the specialist\'s "Prowizja"; null = not set'),
        commissionBase: commissionBaseSchema,
        commissionGrosze: money(
          'RP (08.12): services after discounts × commission, rounded to whole hundredths; 0 when not set',
        ),
        monthTopUpGrosze: money(
          'Part of commissionGrosze for earlier days of the month after reaching a higher rate. Returned only when withSteps=1 and the top-up is nonzero',
        ).optional(),
        productCommissionPercent: z
          .number()
          .describe('Owner 08.12.2026: "% od sprzedaży produktów"; 0 = none'),
        productCommissionBase: commissionBaseSchema,
        productCommissionGrosze: money(
          'Owner 08.12.2026: products sold × product commission, rounded to whole hundredths',
        ),
        payoutGrosze: money('RP (08.12): "Do wypłaty" = commission + product commission + tips'),
      }),
    ),
    totalGrosze: money(
      'Visit receipts and counter sales across specialists and, for the location, sales of the salon and shop orders handed over that day',
    ),
    unassignedProductsGrosze: money(
      'Products without commission attribution, with the shop orders handed over that day; location summary only',
    ).optional(),
    salesTaxGrosze: money(
      'Only for the whole salon in the USA: sales tax collected that day, in no other sum here',
    ).optional(),
    ownerShareGrosze: money(
      'RP (08.12): "Zostaje w salonie" = services after discounts + products − commissions on services and products (tips are the specialists\')',
    )
      .nullable()
      .describe('null in a specialist’s own summary'),
    payments: z.array(
      z.strictObject({
        method: tenderMethod,
        amountGrosze: money('Amount by tender'),
      }),
    ),
  }),
);
export type DaySummary = z.infer<typeof daySummarySchema>;

// Internal salon views opt in to the additional compensation details.
export const teamRatesSchema = responseSchema(
  'TeamRates',
  z.strictObject({
    staff: z
      .array(
        staffRates.extend({
          ratePlan: z
            .strictObject({
              wholeMonth: z
                .boolean()
                .describe(
                  'true = the reached percent pays the whole month, false = only the excess',
                ),
              steps: z.array(z.strictObject({ fromGrosze: z.number().int(), percent: z.number() })),
            })
            .optional()
            .describe('Steps by monthly revenue; left out for one fixed percent'),
          monthServicesGrosze: money('Paid services of this month, with steps only').optional(),
        }),
      )
      .describe("Every specialist of the location, in the salon's order"),
  }),
);
export type TeamRatesResponse = z.infer<typeof teamRatesSchema>;
export type DayMoneyResponse = DaySummary;

const nullableVat = (what: string) =>
  z
    .number()
    .int()
    .nullable()
    .describe(
      `${what}, in hundredths of the salon currency; null = no VAT to show (not a payer, or not set yet)`,
    );
const netAmounts = {
  grossGrosze: money('Rung up, after discounts, with VAT'),
  vatGrosze: nullableVat('VAT in it'),
  withoutVatGrosze: nullableVat('What is left without VAT'),
  commissionPercent: z
    .number()
    .nullable()
    .describe(
      "The specialist's percent; null when no single percent gives the amount (none set, several specialists or steps, sold without a specialist)",
    ),
  commissionGrosze: money("The specialists' part, without the month's top-up"),
  netGrosze: money('What stays with the salon'),
};
const netCategory = z.strictObject({
  ...netAmounts,
  vatPercent: z.number().nullable(),
  commissionBase: z
    .enum(['gross', 'net'])
    .describe('The percent is counted from the price with VAT (gross) or without (net)'),
  monthTopUpGrosze: money(
    'The month reached a higher step for all its visits: the difference for its earlier days; services only, 0 = none',
  ),
  purchaseCostGrosze: money('Purchase cost of the products sold, where known'),
  lines: z
    .array(
      z.strictObject({
        ...netAmounts,
        id: z.string(),
        name: z.string(),
        quantity: z.number().int(),
        time: z
          .string()
          .describe('Salon time: the start of the visit, or the hand-over of an order'),
        staffName: z.string().nullable().describe('null = without a specialist, a shop order too'),
        methods: z
          .array(tenderMethod)
          .describe('How it was paid; empty when there was nothing to pay'),
        purchaseCostGrosze: money('Purchase cost')
          .nullable()
          .describe('null = not written with the sale; always null for a service'),
      }),
    )
    .describe('Newest first; they add up to the amounts above'),
});

/** "Чистыми салону" of a day; owners only. */
export const dayNetSchema = responseSchema(
  'DayNet',
  z.strictObject({
    date: z.string(),
    currency: z.string(),
    vatConfigured: z.boolean().describe('false = the owner has not set VAT: net is without it'),
    vatPayer: z.boolean().nullable().describe('On this day; null = not set'),
    netGrosze: money('Revenue − VAT − commissions − top-ups − purchase cost'),
    revenueGrosze: money('Services after discounts + products; no tips, vouchers sold or delivery'),
    payments: z
      .array(z.strictObject({ method: tenderMethod, amountGrosze: money('Amount') }))
      .describe('Only those used, most money first; they add up to the revenue'),
    vatGrosze: nullableVat('VAT of the revenue'),
    commissionGrosze: money("The specialists' part, without the month's top-up"),
    monthTopUpGrosze: money("The month's top-up; 0 = none that day"),
    purchaseCostGrosze: money('Purchase cost of the products sold, where known'),
    productsWithoutCost: z
      .number()
      .int()
      .describe('Pieces sold without a purchase price: their cost is not in purchaseCostGrosze'),
    services: netCategory,
    products: netCategory,
    tipsGrosze: money("Tips: wholly the specialists', outside revenue"),
    vouchersSoldGrosze: money('Gift vouchers sold that day, outside revenue'),
    deliveryFeesGrosze: money('Courier delivery collected with orders, outside revenue'),
    salesTaxGrosze: money(
      'Only for the whole salon in the USA: sales tax collected that day, in no other sum here',
    ).optional(),
  }),
);
export type DayNet = z.infer<typeof dayNetSchema>;

const partOfDay = {
  revenueGrosze: money('Services after discounts + products credited here, however they were paid'),
  payments: z
    .array(z.strictObject({ method: tenderMethod, amountGrosze: money('Amount') }))
    .describe('Only those used, most money first; they add up to the revenue'),
  vatGrosze: nullableVat('Owners only: VAT of the revenue'),
  purchaseCostGrosze: money('Owners only: purchase cost of the products, where known').nullable(),
  productsWithoutCost: z
    .number()
    .int()
    .nullable()
    .describe('Owners only: pieces sold without a known purchase price'),
  netGrosze: money('Owners only: what stays with the salon').nullable(),
};
const dayRow = z.strictObject({
  id: z.string(),
  visitId: z.string().nullable().describe('The visit to open; null = there is none to open'),
  source: z.enum(['visit', 'pickup', 'courier', 'counter']),
  time: z.string().describe('Salon time'),
  customer: z.string().nullable(),
  items: z.array(z.strictObject({ name: z.string(), quantity: z.number().int() })),
  amountGrosze: money(
    'What it brought here; of an unpaid visit what is still due, with the sales tax in the USA',
  ),
  methods: z.array(tenderMethod),
  note: z.string().nullable().describe('What the staff noted about the payment of their visit'),
  paid: z.boolean().describe('false = the visit is over and not paid: it is in no amount'),
});

/** The day of a salon taken apart: every amount belongs to one specialist or to `sale`. */
export const dayReportSchema = responseSchema(
  'DayReport',
  z.strictObject({
    date: z.string(),
    currency: z.string(),
    scope: z.enum(['location', 'own']),
    settles: z.boolean().describe('Specialists settle their day themselves'),
    clients: z
      .number()
      .int()
      .describe(
        'Different people served that day; a visit without a client card counts on its own',
      ),
    services: z.number().int().describe('Visits that took place, paid or not'),
    revenueGrosze: money('Services after discounts + products; no tips, vouchers sold or delivery'),
    payments: partOfDay.payments,
    servicesGrosze: money('Services in the revenue'),
    productsGrosze: money('Products in the revenue'),
    salesTaxGrosze: money(
      'Only for the whole salon in the USA: sales tax collected that day, in no other sum here',
    ).optional(),
    commissionGrosze: money("The specialists' part, with the month's top-ups"),
    staff: z.array(
      z.strictObject({
        ...partOfDay,
        id: z.string(),
        name: z.string(),
        clients: z.number().int(),
        services: z.number().int(),
        commissionGrosze: money('Services + products + top-up; no tips'),
        serviceCommissionGrosze: money('From services, without the top-up'),
        servicePercent: z.number().nullable().describe('null = none set, or paid by steps'),
        serviceBase: commissionBaseSchema,
        productCommissionGrosze: money('From products'),
        productPercent: z.number().nullable(),
        productBase: commissionBaseSchema,
        monthTopUpGrosze: money("The month's top-up; 0 = none that day"),
        tipsGrosze: money('Tips, outside the revenue'),
        payoutGrosze: money('Commission + the tips still to be handed over'),
        settled: z
          .boolean()
          .nullable()
          .describe('null = specialists do not settle, or there is nothing to settle'),
        settledAt: z.string().nullable().describe('Salon time'),
        rows: z.array(dayRow).describe('Oldest first; the paid ones add up to the revenue'),
      }),
    ),
    sale: z
      .strictObject({
        ...partOfDay,
        quantity: z.number().int().describe('Pieces'),
        rows: z.array(dayRow),
      })
      .nullable()
      .describe('Products sold without a specialist; null = none, or a specialist asks'),
    net: dayNetSchema.nullable().describe('Owners only'),
  }),
);
export type DayReport = z.infer<typeof dayReportSchema>;
