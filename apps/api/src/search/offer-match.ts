import { openSql } from '../common/platform-access';
import { likeText } from '../common/same-text';
import { Prisma } from '../generated/prisma/client';
import { MARKED, PLAIN, stemPattern, type OfferWord } from '../scheduling/search-words';

/** Nothing says this word about the pair. */
const NO = 9;
/** Only the salon's own name or address says it: nobody is known to do the service. */
const PLACE_ONLY = 4;

const plainSql = (text: Prisma.Sql) => Prisma.sql`translate(lower(${text}), ${MARKED}, ${PLAIN})`;
const col = (name: string, index: number) => Prisma.raw(`${name}${index}`);
const list = (parts: Prisma.Sql[]) => (parts.length ? Prisma.join(parts, '') : Prisma.empty);

/**
 * Owner 02.01.2027: every bookable pair "specialist + a service they do" and how well the words
 * fit it, as CTEs to put before a query. `location` and `staff` narrow the salons (alias `l`) and
 * the specialists (alias `sm`) first, before any text is compared.
 *
 * Each word must fit the pair itself: 0 = the service's name, the specialist's name or the skill
 * the salon marked says it, 1 = the service in another language or form (or another service of a
 * specialist with the skill), 2 = the service's
 * category, 3 = the specialist's trade, while the service is not plainly another one, 4 = only the
 * salon's name. Of one specialist only the services that fit best are kept: looking for a haircut
 * never brings their styling.
 *
 * - `pair`: location_id, staff_id, service_id, price, minutes, name, service_order, l0…ln;
 * - `hit`: pairs where every word fits: + level, by_service, by_person.
 */
export function offerMatch(
  words: OfferWord[],
  scope: { location?: Prisma.Sql; staff?: Prisma.Sql } = {},
): Prisma.Sql {
  const like = (word: OfferWord) => `%${likeText(word.text)}%`;
  const placeCols = words.map(
    (w, i) =>
      Prisma.sql`, ${plainSql(
        Prisma.sql`l.name || ' ' || l.city || ' ' || l.address_line`,
      )} LIKE ${like(w)} AS ${col('p', i)}`,
  );
  const staffCols = words.map((w, i) => {
    const person = Prisma.sql`' ' || ${plainSql(
      Prisma.sql`sm.display_name`,
    )} LIKE ${`% ${likeText(w.text)}%`}`;
    const skill = w.skill ? Prisma.sql`${w.skill} = ANY(sm.skills::text[])` : Prisma.sql`false`;
    const trade = w.specialties.length
      ? Prisma.sql`sm.specialties::text[] && ${w.specialties}::text[]`
      : Prisma.sql`false`;
    return Prisma.sql`, ${person} AS ${col('t', i)}, coalesce(${skill}, false) AS ${col('k', i)}, coalesce(${trade}, false) AS ${col('x', i)}`;
  });
  const nameCols = words.map((w, i) => {
    const stems = w.stems.length ? stemPattern(w.stems) : null;
    const says = (text: Prisma.Sql) =>
      stems
        ? Prisma.sql`(${text} LIKE ${like(w)} OR ${text} ~ ${stems})`
        : Prisma.sql`${text} LIKE ${like(w)}`;
    const other = w.others.length
      ? Prisma.sql`n.plain_name ~ ${stemPattern(w.others)}`
      : Prisma.sql`false`;
    const about = w.about.length
      ? Prisma.sql`n.plain_name ~ ${stemPattern(w.about)}`
      : Prisma.sql`true`;
    return Prisma.sql`, CASE
      WHEN n.plain_name LIKE ${like(w)} THEN 0
      WHEN ${says(Prisma.sql`n.plain_name`)} THEN 1
      WHEN ${says(Prisma.sql`n.plain_category`)} AND NOT ${other} THEN 2
      ELSE ${NO}::int END AS ${col('n', i)}, NOT ${other} AS ${col('g', i)}
      , ${about} AS ${col('a', i)}`;
  });
  const pairCols = words.map((w, i) => {
    const [p, t, k, x, n, g, a] = ['p', 't', 'k', 'x', 'n', 'g', 'a'].map((name) => col(name, i));
    if (w.stems.length === 0) {
      return Prisma.sql`, CASE WHEN st.${t} OR lo.${p} THEN 0 ELSE nm.${n} END AS ${col('l', i)}
        , NOT st.${t} AND nm.${n} < ${NO} AS ${col('s', i)}, st.${t}`;
    }
    return Prisma.sql`, LEAST(nm.${n}, CASE WHEN st.${t} OR (st.${k} AND nm.${a}) THEN 0
        WHEN st.${k} THEN 1
        WHEN st.${x} AND nm.${g} THEN 3 WHEN lo.${p} THEN ${PLACE_ONLY} ELSE ${NO} END) AS ${col('l', i)}
      , NOT st.${t} AND (nm.${n} < ${NO} OR st.${k} OR (st.${x} AND nm.${g})) AS ${col('s', i)}, st.${t}`;
  });
  const each = (name: string, glue: string) =>
    words.length
      ? Prisma.join(
          words.map((_, i) => col(name, i)),
          glue,
        )
      : null;
  const level = words.length ? Prisma.sql`GREATEST(${each('l', ', ')})` : Prisma.sql`0`;
  return Prisma.sql`lo AS MATERIALIZED (
      SELECT l.id ${list(placeCols)} FROM location l
      WHERE l.online_booking_enabled AND ${openSql('booking')} AND ${scope.location ?? Prisma.sql`true`}
    ), st AS MATERIALIZED (
      SELECT sm.id, sm.location_id ${list(staffCols)}
      FROM staff_member sm JOIN lo ON lo.id = sm.location_id JOIN location l ON l.id = lo.id
      WHERE sm.active AND ${scope.staff ?? Prisma.sql`true`}
    ), sv AS MATERIALIZED (
      SELECT s.id, s.location_id, s.name, c.name AS category, s.price_grosze, s.duration_minutes,
        s.sort_order
      FROM service s JOIN lo ON lo.id = s.location_id
      LEFT JOIN service_category c ON c.id = s.category_id
      WHERE s.active
    ), nm AS MATERIALIZED (
      SELECT n.name, n.category ${list(nameCols)} FROM (
        SELECT name, category, ${plainSql(Prisma.sql`name`)} AS plain_name,
          ${plainSql(Prisma.sql`coalesce(category, '')`)} AS plain_category
        FROM sv GROUP BY name, category
      ) n
    ), pair AS (
      SELECT sv.location_id, st.id AS staff_id, sv.id AS service_id, sv.name,
        coalesce(ss.price_grosze, sv.price_grosze) AS price,
        coalesce(ss.duration_minutes, sv.duration_minutes) AS minutes,
        sv.sort_order AS service_order ${list(pairCols)}
      FROM st JOIN staff_service ss ON ss.staff_id = st.id
      JOIN sv ON sv.id = ss.service_id JOIN lo ON lo.id = sv.location_id
      JOIN nm ON nm.name = sv.name AND nm.category IS NOT DISTINCT FROM sv.category
    ), fits AS (
      SELECT pair.*, ${level} AS level,
        ${each('s', ' OR ') ?? Prisma.sql`false`} AS by_service,
        ${each('t', ' OR ') ?? Prisma.sql`false`} AS by_person
      FROM pair
    ), best AS (
      SELECT fits.*, min(level) OVER (PARTITION BY staff_id) AS own, min(level) OVER () AS top
      FROM fits WHERE level < ${NO}
    ), hit AS (
      SELECT * FROM best WHERE level = own AND (level < ${PLACE_ONLY} OR top = ${PLACE_ONLY})
    )`;
}

/** Salons where every word fits somebody, though not one specialist: only when nobody does alone. */
export const anySalonFit = (words: OfferWord[]): Prisma.Sql =>
  Prisma.join(
    words.map((_, i) => Prisma.sql`bool_or(${col('l', i)} < ${NO})`),
    ' AND ',
  );
