import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

export const salonQuery = z.strictObject({
  search: z.string().trim().max(120).default(''),
  filter: z.enum(['all', 'call', 'new', 'booking_off']).default('all'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
});

export const panelSalon = responseSchema(
  'PanelSalon',
  z.strictObject({
    id: z.uuid(),
    name: z.string(),
    city: z.string(),
    nip: z.string().nullable(),
    registeredAt: z.iso.datetime(),
    firstOnlineVisitAt: z.iso
      .datetime()
      .nullable()
      .describe('Start of the first completed online visit'),
    lastLoginAt: z.iso
      .datetime()
      .nullable()
      .describe('Last sign-in by a current member with access to this location'),
    weeklyVisits: z
      .array(z.number().int())
      .length(4)
      .describe('Completed visits in rolling 7-day periods, oldest first'),
    visits28d: z.number().int(),
    onlineBookingEnabled: z.boolean(),
    status: z
      .enum(['new', 'active', 'booking_off'])
      .describe('Booking off takes precedence. New means no completed visits yet.'),
    callReasons: z
      .array(z.enum(['visits_halved', 'no_login_10d', 'booking_off']))
      .describe(
        'Week 4 at most half of week 1 (when week 1 was nonzero), no team login for 10 days, or booking off',
      ),
  }),
);

export const panelSalonList = responseSchema(
  'PanelSalonList',
  z.strictObject({ items: z.array(panelSalon), hasMore: z.boolean() }),
);

type Query = z.infer<typeof salonQuery>;
type Salon = z.infer<typeof panelSalon>;
type Row = Omit<Salon, 'registeredAt' | 'firstOnlineVisitAt' | 'lastLoginAt' | 'visits28d'> & {
  registeredAt: Date;
  firstOnlineVisitAt: Date | null;
  lastLoginAt: Date | null;
};

// The list and the card share one snapshot and one allowlist. Only aggregate visit
// activity crosses this boundary. In particular there is no customer join.
export async function readSalons(prisma: PrismaService, query: Query, id?: string) {
  const { search, filter, limit, offset } = query;
  const nip = search.replace(/[\s-]/g, '');
  const match = search
    ? Prisma.sql`AND (
    strpos(lower(l.name), lower(${search})) > 0 OR strpos(lower(l.city), lower(${search})) > 0
    OR (${nip} <> '' AND strpos(o.nip, ${nip}) > 0)
  )`
    : Prisma.empty;
  const where = {
    all: Prisma.empty,
    call: Prisma.sql`WHERE cardinality("callReasons") > 0`,
    new: Prisma.sql`WHERE status = 'new'`,
    booking_off: Prisma.sql`WHERE status = 'booking_off'`,
  }[filter];

  // For ordinary searches, page before computing activity. Filters that depend
  // on those metrics must instead run before the page is cut.
  const page = Prisma.sql`LIMIT ${limit + 1} OFFSET ${offset}`;
  const rows = await prisma.$queryRaw<Row[]>`
    WITH locations AS (
      SELECT l.id, l.name, l.city, o.nip, l.created_at, l.organization_id, l.online_booking_enabled
      FROM location l JOIN organization o ON o.id = l.organization_id
      WHERE true ${id ? Prisma.sql`AND l.id = ${id}::uuid` : Prisma.empty} ${match}
      ${filter === 'all' ? Prisma.sql`ORDER BY l.name, l.id ${page}` : Prisma.empty}
    ), activity AS (
      SELECT l.id, l.name, l.city, l.nip, l.created_at AS "registeredAt",
        l.online_booking_enabled AS "onlineBookingEnabled",
        (SELECT min(a.start_at) FROM appointment a
         WHERE a.location_id = l.id AND a.source = 'online' AND a.status = 'completed'
           AND a.start_at < now()) AS "firstOnlineVisitAt",
        (SELECT max(s.created_at) FROM membership m
         JOIN session s ON s.user_id = m.user_id
         LEFT JOIN membership_location ml ON ml.membership_id = m.id AND ml.location_id = l.id
         WHERE m.organization_id = l.organization_id AND m.status = 'active'
           AND (m.role = 'owner' OR ml.location_id IS NOT NULL)) AS "lastLoginAt",
        CASE WHEN NOT l.online_booking_enabled THEN 'booking_off'
             WHEN EXISTS (SELECT 1 FROM appointment a WHERE a.location_id = l.id
                          AND a.status = 'completed' AND a.start_at < now()) THEN 'active'
             ELSE 'new' END AS status,
        weeks.counts AS "weeklyVisits"
      FROM locations l
      CROSS JOIN LATERAL (
        SELECT ARRAY[
          count(*) FILTER (WHERE start_at < now() - interval '21 days'),
          count(*) FILTER (WHERE start_at >= now() - interval '21 days' AND start_at < now() - interval '14 days'),
          count(*) FILTER (WHERE start_at >= now() - interval '14 days' AND start_at < now() - interval '7 days'),
          count(*) FILTER (WHERE start_at >= now() - interval '7 days')
        ]::int[] AS counts
        FROM appointment WHERE location_id = l.id AND status = 'completed'
          AND start_at >= now() - interval '28 days' AND start_at < now()
      ) weeks
    ), signals AS (
      SELECT activity.*, array_remove(ARRAY[
        CASE WHEN "weeklyVisits"[1] > 0 AND 2 * "weeklyVisits"[4] <= "weeklyVisits"[1] THEN 'visits_halved' END,
        CASE WHEN greatest("registeredAt", "lastLoginAt") <= now() - interval '10 days' THEN 'no_login_10d' END,
        CASE WHEN NOT "onlineBookingEnabled" THEN 'booking_off' END
      ], NULL) AS "callReasons"
      FROM activity
    )
    SELECT * FROM signals ${where}
    ORDER BY name, id ${filter === 'all' ? Prisma.empty : page}`;

  return {
    items: rows.slice(0, limit).map((row) =>
      panelSalon.parse({
        ...row,
        registeredAt: row.registeredAt.toISOString(),
        firstOnlineVisitAt: row.firstOnlineVisitAt?.toISOString() ?? null,
        lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
        visits28d: row.weeklyVisits.reduce((sum, n) => sum + n, 0),
      }),
    ),
    hasMore: rows.length > limit,
  };
}
