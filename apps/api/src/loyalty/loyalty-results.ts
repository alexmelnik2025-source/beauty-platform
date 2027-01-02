import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, localToday, zonedToInstant } from '../scheduling/time';
import { addMonths } from '../staff-alerts/my-analysis';

/** How long a client has to come again for "Wrócili w 60 dni". */
const RETURN_DAYS = 60;

export const loyaltyResultsQuerySchema = z
  .object({
    months: z
      .enum(['1', '3', '12'])
      .default('3')
      .transform(Number)
      .describe('The last month, three months or year, up to today'),
  })
  .strict();
export type LoyaltyResultsQuery = z.infer<typeof loyaltyResultsQuerySchema>;

const grosze = (what: string) => z.number().int().describe(what);
const group = z.strictObject({
  clients: z.number().int(),
  returned: z.number().int(),
  percent: z.number().int().nullable().describe('null = nobody to count'),
});

export const loyaltyResultsSchema = responseSchema(
  'LoyaltyResults',
  z.strictObject({
    from: z.iso.date(),
    to: z.iso.date().describe('Today; the whole day counts'),
    wholeSalon: z
      .boolean()
      .describe('false = only the visits of the branches this manager works in'),
    currencies: z
      .array(
        z.strictObject({
          currency: z.string().describe('ISO 4217; currencies are never added up'),
          issuedGrosze: grosze('Given in the period, less what was taken back'),
          spentGrosze: grosze('Spent in the period, less what was given back'),
          expiredGrosze: grosze('Went off in the period').nullable(),
          heldGrosze: grosze('What the clients have now').nullable(),
          revenueGrosze: grosze('Paid visits (less discounts) and products of the period'),
          costPercent: z
            .number()
            .nullable()
            .describe('What was spent as a share of the revenue, to a tenth; null = no revenue'),
        }),
      )
      .describe('expiredGrosze and heldGrosze are null when wholeSalon is false'),
    returns: z
      .strictObject({
        days: z.number().int(),
        from: z.iso.date(),
        to: z.iso.date(),
        withBonuses: group,
        withoutBonuses: group,
      })
      .describe(
        'Clients by their first visit between from and to (60 days earlier than the period, so ' +
          'everybody had the 60 days): who came again. withBonuses = that visit gave or took ' +
          'bonuses. A difference, not a proof',
      ),
  }),
);
export type LoyaltyResults = z.infer<typeof loyaltyResultsSchema>;

interface Flow {
  currency: string;
  issued: number;
  spent: number;
  expired: number;
}

/** N16 "Wyniki": what the bonus program gave and cost, straight from the ledger. */
@Injectable()
export class LoyaltyResultsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(
    m: MembershipContext,
    { months }: LoyaltyResultsQuery,
    now = new Date(),
  ): Promise<LoyaltyResults> {
    const branches = await this.prisma.location.findMany({
      where: { organizationId: m.organizationId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, currency: true, timezone: true },
    });
    const own = branches.filter((l) => m.role === 'owner' || m.locationIds.includes(l.id));
    const wholeSalon = own.length === branches.length;
    const timezone = (own[0] ?? branches[0])?.timezone ?? 'Europe/Warsaw';
    const to = localToday(now.getTime(), timezone);
    const from = addMonths(to, -months);
    const start = (date: string) => new Date(zonedToInstant(date, 0, timezone));
    const range = { gte: start(from), lt: start(addDays(to, 1)) };
    const ids = own.map((l) => l.id);
    const ofBranches = wholeSalon
      ? Prisma.empty
      : Prisma.sql`AND a.location_id = ANY(${ids}::uuid[])`;

    const [flows, held, services, products, returns] = await Promise.all([
      // An entry and what took it back later are one: the day of the entry counts.
      this.prisma.$queryRaw<Flow[]>`
        SELECT acc.currency,
          COALESCE(SUM(t.points + COALESCE(r.points, 0))
            FILTER (WHERE t.type IN ('earn', 'adjust')), 0)::float8 AS issued,
          COALESCE(-SUM(t.points + COALESCE(r.points, 0))
            FILTER (WHERE t.type = 'redeem'), 0)::float8 AS spent,
          COALESCE(-SUM(t.points) FILTER (WHERE t.type = 'expire'), 0)::float8 AS expired
        FROM loyalty_transaction t
        JOIN loyalty_account acc ON acc.id = t.account_id
        JOIN loyalty_program p ON p.id = acc.program_id
        LEFT JOIN loyalty_transaction r ON r.reverses_id = t.id
        LEFT JOIN appointment a ON a.id = t.appointment_id
        WHERE p.organization_id = ${m.organizationId}::uuid
          AND t.created_at >= ${range.gte} AND t.created_at < ${range.lt}
          ${ofBranches}
        GROUP BY acc.currency`,
      wholeSalon
        ? this.prisma.loyaltyAccount.groupBy({
            by: ['currency'],
            where: { program: { organizationId: m.organizationId } },
            _sum: { balance: true },
          })
        : [],
      // The same revenue as in the reports: paid visits less discounts…
      this.prisma.appointment.groupBy({
        by: ['locationId'],
        where: {
          locationId: { in: ids },
          status: 'completed',
          paidAt: { not: null },
          startAt: range,
        },
        _sum: { priceGrosze: true, discountGrosze: true },
      }),
      // …and products by the day of their bill.
      this.prisma.$queryRaw<{ locationId: string; total: number }[]>`
        SELECT s.location_id AS "locationId",
               SUM(s.quantity::bigint * s.unit_price_grosze)::float8 AS total
        FROM product_sale s LEFT JOIN appointment a ON a.id = s.appointment_id
        WHERE s.location_id = ANY(${ids}::uuid[])
          AND COALESCE(a.start_at, s.created_at) >= ${range.gte}
          AND COALESCE(a.start_at, s.created_at) < ${range.lt}
        GROUP BY s.location_id`,
      this.returns(ids, addDays(from, -RETURN_DAYS), addDays(to, -RETURN_DAYS), start),
    ]);

    const revenue = new Map<string, number>();
    const currencyOf = new Map(own.map((l) => [l.id, l.currency]));
    const sell = (locationId: string, amount: number) => {
      const currency = currencyOf.get(locationId)!;
      revenue.set(currency, (revenue.get(currency) ?? 0) + amount);
    };
    for (const row of services)
      sell(row.locationId, (row._sum.priceGrosze ?? 0) - (row._sum.discountGrosze ?? 0));
    for (const row of products) sell(row.locationId, row.total);

    // Zloty first, then by the age of the branch, then the ones the company has left.
    const currencies = [
      ...new Set([
        ...own.map((l) => l.currency).sort((a, b) => Number(b === 'PLN') - Number(a === 'PLN')),
        ...flows.map((f) => f.currency),
        ...held.filter((h) => h._sum.balance).map((h) => h.currency),
      ]),
    ];
    return {
      from,
      to,
      wholeSalon,
      currencies: currencies.map((currency) => {
        const flow = flows.find((f) => f.currency === currency);
        const spentGrosze = flow?.spent ?? 0;
        const revenueGrosze = revenue.get(currency) ?? 0;
        return {
          currency,
          issuedGrosze: flow?.issued ?? 0,
          spentGrosze,
          expiredGrosze: wholeSalon ? (flow?.expired ?? 0) : null,
          heldGrosze: wholeSalon
            ? (held.find((h) => h.currency === currency)?._sum.balance ?? 0)
            : null,
          revenueGrosze,
          costPercent:
            revenueGrosze > 0 ? Math.round((spentGrosze * 1000) / revenueGrosze) / 10 : null,
        };
      }),
      returns,
    };
  }

  private async returns(
    locationIds: string[],
    from: string,
    to: string,
    start: (date: string) => Date,
  ): Promise<LoyaltyResults['returns']> {
    const rows = await this.prisma.$queryRaw<
      { bonuses: boolean; clients: number; returned: number }[]
    >`
      WITH first_visit AS (
        SELECT DISTINCT ON (a.customer_id) a.id, a.customer_id, a.start_at, l.timezone
        FROM appointment a JOIN location l ON l.id = a.location_id
        WHERE a.location_id = ANY(${locationIds}::uuid[]) AND a.customer_id IS NOT NULL
          AND a.status = 'completed'
          AND a.start_at >= ${start(from)} AND a.start_at < ${start(addDays(to, 1))}
        ORDER BY a.customer_id, a.start_at, a.id
      ), counted AS (
        SELECT
          EXISTS (
            SELECT 1 FROM loyalty_transaction t
            LEFT JOIN loyalty_transaction r ON r.reverses_id = t.id
            WHERE t.appointment_id = v.id AND t.type IN ('earn', 'redeem') AND r.id IS NULL
          ) AS bonuses,
          EXISTS (
            SELECT 1 FROM appointment n
            WHERE n.customer_id = v.customer_id AND n.status = 'completed'
              AND n.location_id = ANY(${locationIds}::uuid[])
              AND (n.start_at AT TIME ZONE v.timezone)::date
                  > (v.start_at AT TIME ZONE v.timezone)::date
              AND (n.start_at AT TIME ZONE v.timezone)::date
                  <= (v.start_at AT TIME ZONE v.timezone)::date + ${RETURN_DAYS}::int
          ) AS came
        FROM first_visit v
      )
      SELECT bonuses, COUNT(*)::int AS clients, (COUNT(*) FILTER (WHERE came))::int AS returned
      FROM counted GROUP BY bonuses`;
    const count = (bonuses: boolean) => {
      const { clients = 0, returned = 0 } = rows.find((r) => r.bonuses === bonuses) ?? {};
      return {
        clients,
        returned,
        percent: clients ? Math.round((returned * 100) / clients) : null,
      };
    };
    return {
      days: RETURN_DAYS,
      from,
      to,
      withBonuses: count(true),
      withoutBonuses: count(false),
    };
  }
}
