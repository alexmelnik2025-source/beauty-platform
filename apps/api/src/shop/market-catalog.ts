import { openSql } from '../common/platform-access';
import { AppException } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import { likeText } from '../common/same-text';
import { Prisma } from '../generated/prisma/client';
import { marketCursor, type PublicShopListResponse, type PublicShopQuery } from './shop.schemas';

type Market = { country: string; currency: string };
type Hit = {
  id: string;
  name: string;
  price: number;
  offer: string;
  sellerCount: number;
  offerCount: number;
};
type Results = {
  hits: Hit[];
  total: number;
  facets: NonNullable<PublicShopListResponse['facets']>;
};

function readCursor(token: string | undefined, scope: string) {
  if (!token || token === 'start') return;
  try {
    const key = marketCursor.parse(JSON.parse(Buffer.from(token, 'base64url').toString('utf8')));
    if (key.scope === scope) return key;
  } catch {
    // Invalid tokens and tokens for a different filter set have the same public error.
  }
  const message = 'Invalid catalogue cursor';
  throw new AppException(400, 'VALIDATION_ERROR', message, [{ path: 'cursor', message }]);
}

function contains(field: Prisma.Sql, word: string) {
  const literal = Prisma.sql`${field} LIKE market_fold(${'%' + likeText(word) + '%'})`;
  if (!/^\p{L}{4,}$/u.test(word)) return literal;
  // Even a transposition leaves either the prefix or the suffix intact. Long words can
  // therefore use a trigram index before checking the precise one-edit distance.
  const letters = Array.from(word);
  const half = Math.floor((letters.length - 1) / 2);
  const candidate = Prisma.sql`(
    ${field} LIKE market_fold(${'%' + letters.slice(0, half).join('') + '%'})
    OR ${field} LIKE market_fold(${'%' + letters.slice(-half).join('') + '%'})
  ) AND`;
  return Prisma.sql`(${candidate} (${literal} OR market_typo(${field}, market_fold(${word}))))`;
}

function search(q: string) {
  const code = q.replace(/[\s-]+/g, '');
  if (/^\d{8,14}$/.test(code)) {
    return Prisma.sql`(c.ean = ${code} OR c.variant_codes @> ARRAY[${code}]::text[])`;
  }
  // Separate index scans for the two tables. All variant hits must belong to this
  // particular offer, never a hidden or differently priced sibling of the same card.
  const words = [...new Set(q.split(/\s+/))].sort((a, b) => b.length - a.length);
  return Prisma.join(
    words.map((word, index) =>
      index > 0
        ? Prisma.sql`(${contains(Prisma.sql`market_fold(coalesce(c.brand, '') || ' ' || c.name)`, word)}
          OR ${contains(Prisma.sql`market_fold(p.variant_label)`, word)})`
        : Prisma.sql`(
    c.id IN (SELECT id FROM catalog_product WHERE
      ${contains(Prisma.sql`market_fold(coalesce(brand, '') || ' ' || name)`, word)})
    OR p.id IN (SELECT id FROM product
      WHERE active AND status = 'active' AND in_salon_shop AND in_marketplace
      AND ${contains(Prisma.sql`market_fold(variant_label)`, word)})
  )`,
    ),
    ' AND ',
  );
}

/** The SQL mirrors offerWhere(market, 'market'). Reapply that guard at hydration too. */
export async function catalogPage(
  db: Prisma.TransactionClient,
  market: Market | undefined,
  query: PublicShopQuery,
) {
  const {
    cursor,
    page,
    pageSize,
    q,
    city,
    category,
    brand,
    salon,
    available,
    minPriceGrosze,
    maxPriceGrosze,
    sort = 'name',
  } = query;
  const scope = hashToken(
    JSON.stringify([
      market?.country,
      market?.currency,
      q,
      city,
      category,
      brand,
      salon,
      available,
      minPriceGrosze,
      maxPriceGrosze,
      sort,
    ]),
  );
  const key = readCursor(cursor, scope);
  const currentPage = key?.page ?? page;
  if (!market) {
    return {
      hits: [],
      page: currentPage,
      total: 0,
      nextCursor: null,
      facets: {
        brands: [],
        categories: [],
        salons: [],
        available: 0,
        minPriceGrosze: null,
        maxPriceGrosze: null,
      },
    };
  }

  const filters = [
    q && search(q),
    category && Prisma.sql`c.category = ${category}::shop_category`,
    brand && Prisma.sql`c.brand = ${brand}`,
    city && Prisma.sql`l.city ILIKE ${likeText(city)}`,
    salon && Prisma.sql`l.slug = ${salon}`,
    minPriceGrosze != null && Prisma.sql`p.price_grosze >= ${minPriceGrosze}`,
    maxPriceGrosze != null && Prisma.sql`p.price_grosze <= ${maxPriceGrosze}`,
  ].filter((f): f is Prisma.Sql => !!f);
  const direction = sort === 'priceAsc' ? 1 : sort === 'priceDesc' ? -1 : 0;
  const after = key
    ? Prisma.sql`WHERE (price * ${direction}, name, id) >
    (${key.price * direction}, ${key.name}, ${key.id}::uuid)`
    : Prisma.empty;
  // Only legacy numbered searches can request an offset. Cursor pages seek from the
  // last key, even if the corresponding product has since been withdrawn.
  const offset = page > 1 ? Prisma.sql`OFFSET ${(page - 1) * pageSize}` : Prisma.empty;
  const [result] = await db.$queryRaw<Results[]>`
    WITH visible AS (
      SELECT c.id, c.name, c.category, c.brand, l.slug, l.name AS salon, so.seller_id,
             p.id AS offer, p.price_grosze AS price,
             NOT l.shop_paused AND (p.stock_quantity IS NULL OR p.stock_quantity > coalesce(h.held, 0)) AS available
      FROM product p
      JOIN catalog_product c ON c.id = p.catalog_product_id
      JOIN location l ON l.id = p.location_id
      JOIN seller_offer so ON so.legacy_product_id = p.id AND so.location_id = l.id
      JOIN seller s ON s.id = so.seller_id AND s.status = 'verified'
      JOIN seller_profile sp ON sp.seller_id = s.id
      JOIN seller_country sc ON sc.seller_id = s.id AND sc.country_code = p.country
      LEFT JOIN (SELECT product_id, sum(quantity) AS held FROM stock_hold GROUP BY product_id) h
        ON h.product_id = p.id
      WHERE p.active AND p.status = 'active' AND p.in_salon_shop AND p.in_marketplace
        AND so.variant_id IS NOT NULL AND l.online_booking_enabled AND ${openSql('market')}
        AND p.country = ${market.country} AND p.currency = ${market.currency}
        AND l.country = p.country AND l.currency = p.currency
        AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
        ${filters.length ? Prisma.sql`AND ${Prisma.join(filters, ' AND ')}` : Prisma.empty}
    ), matching AS (
      SELECT * FROM visible ${available ? Prisma.sql`WHERE available` : Prisma.empty}
    ), cards AS (
      SELECT id, name, category, brand, count(DISTINCT seller_id)::int AS "sellerCount",
        count(*)::int AS "offerCount",
        (array_agg(offer ORDER BY available DESC, price, salon, offer))[1] AS offer,
        coalesce(min(price) FILTER (WHERE available), min(price)) AS price,
        max(price) AS highest, min(price) AS lowest, bool_or(available) AS available
      FROM matching GROUP BY id, name, category, brand
    ), page AS (
      SELECT id, name, price, offer, "sellerCount", "offerCount" FROM cards ${after}
      ORDER BY price * ${direction}, name, id LIMIT ${pageSize + 1} ${offset}
    )
    SELECT count(*)::int AS total,
      coalesce((SELECT jsonb_agg(page ORDER BY price * ${direction}, name, id) FROM page), '[]') AS hits,
      jsonb_build_object(
        'available', count(*) FILTER (WHERE available),
        'minPriceGrosze', min(lowest), 'maxPriceGrosze', max(highest),
        'categories', (SELECT coalesce(jsonb_agg(x ORDER BY category), '[]') FROM
          (SELECT category, count(*) FROM cards GROUP BY category) x),
        'brands', (SELECT coalesce(jsonb_agg(x ORDER BY brand), '[]') FROM
          (SELECT brand, count(*) FROM cards WHERE brand IS NOT NULL GROUP BY brand) x),
        'salons', (SELECT coalesce(jsonb_agg(x ORDER BY name, slug), '[]') FROM
          (SELECT slug, salon AS name, count(DISTINCT id) FROM matching GROUP BY slug, salon) x)
      ) AS facets
    FROM cards`;
  const { hits, total, facets } = result!;
  const last = hits[pageSize - 1];
  const nextCursor =
    last && hits.length > pageSize
      ? Buffer.from(
          JSON.stringify({
            scope,
            name: last.name,
            id: last.id,
            price: last.price,
            page: currentPage + 1,
          }),
        ).toString('base64url')
      : null;
  return { hits: hits.slice(0, pageSize), total, facets, nextCursor, page: currentPage };
}
