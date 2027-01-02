import { channelOpen } from '../common/platform-access';
import { checkoutOffer, sellerForCheckout } from './checkout-seller';
import { randomUUID } from 'node:crypto';
import { AppException, notFound } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import type { MarketBasketItem, Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { lotPlanner, type Plan } from './cosmetic-stock';
import { enabledMarkets } from './country-settings';
import {
  MAX_BASKET_ITEMS,
  skippedOffers,
  type BasketConfirmInput,
  type BasketItemInput,
  type BasketMergeInput,
  type BasketPickupInput,
  type MarketBasketResponse,
  type MergedMarketBasketResponse,
  type SkippedOffers,
  type UnavailableReason,
} from './market-basket.schemas';
import { offerWhere } from './offer-visibility';
import { pickupTimes } from './pickup-times';
import { heldQuantities } from './put-aside';

/**
 * Task A19L: the Market basket of a signed-in client, with offers of several verified sellers.
 * It reserves nothing: the order (market-orders.ts) checks price, stock and permission again.
 *
 * `revision` guards edits against another device; `calculation.version` is what the client agrees
 * to. Any change of price, stock, permission, address or pickup time starts a new calculation.
 */
type Db = Prisma.TransactionClient;
type Reply = { basket: MarketBasketResponse; conflict?: { code: string; message: string } };

/** Stage 1 of the Market sells in Poland only, whatever else is configured. */
const COUNTRY = 'PL';
const CALCULATION_MS = 15 * 60_000;
const MERGE_MEMORY_MS = 30 * 86_400_000;
const INT32_MAX = 2_147_483_647;
/** Orders of the same products queue. */
const TRANSACTION = { timeout: 20_000 };

export const basketOrder = [
  { createdAt: 'asc' },
  { marketOfferId: 'asc' },
] satisfies Prisma.MarketBasketItemOrderByWithRelationInput[];
const basketRows = { items: { orderBy: basketOrder }, pickups: true } as const;
type BasketRow = Prisma.MarketBasketGetPayload<{ include: typeof basketRows }>;

const offerRows = {
  location: true,
  catalogProduct: { select: { brand: true, photo: { select: { id: true } } } },
  sellerOffer: checkoutOffer,
} as const;
type Offer = Prisma.ProductGetPayload<{ include: typeof offerRows }>;

export const changed = {
  code: 'BASKET_CHANGED',
  message: 'The basket has changed. Check it again',
};
const outOfStock = { code: 'OUT_OF_STOCK', message: 'Not enough available pieces' };
const full = { code: 'BASKET_FULL', message: 'The basket has too many products' };

/** Which offers the client may buy now, and why not. Published offers only are `visible`. */
async function checkOffers(
  db: Db,
  personId: string,
  lines: { marketOfferId: string; quantity: number }[],
) {
  const marketOfferId = { in: lines.map((l) => l.marketOfferId) };
  const markets = await enabledMarkets(db);
  const saved = await db.clientMarket.findUnique({
    where: { personId },
    select: { country: true },
  });
  const offers = await db.product.findMany({ where: { marketOfferId }, include: offerRows });
  const market =
    !saved || saved.country === COUNTRY
      ? markets.find((m) => m.countryCode === COUNTRY)
      : undefined;
  const published = await db.product.findMany({
    where: {
      AND: [
        offerWhere(market && { country: COUNTRY, currency: market.currency }, 'market'),
        { marketOfferId },
        { location: { shopPaused: false, shopFulfillment: { has: 'pickup_at_salon' } } },
      ],
    },
    select: { id: true },
  });
  const held = await heldQuantities(
    db,
    offers.map((o) => o.id),
  );
  const visible = new Set(published.map((p) => p.id));
  const plan = market?.requireMarketCosmetics
    ? await lotPlanner(db, [...visible], market)
    : () => undefined;
  const freeStock = (offer: Offer) =>
    offer.stockQuantity === null ? null : offer.stockQuantity - (held.get(offer.id) ?? 0);

  function reasonFor(
    offer: Offer | undefined,
    quantity: number,
    lots: Plan | null | undefined,
  ): UnavailableReason | null {
    if (!market) return 'market_unavailable';
    if (!offer) return 'not_offered';
    if (!visible.has(offer.id)) {
      const { onlineBookingEnabled, shopPaused, shopFulfillment } = offer.location;
      const open =
        onlineBookingEnabled && !shopPaused && shopFulfillment.includes('pickup_at_salon');
      const status = offer.sellerOffer?.sellerLocation.seller.status;
      return open && (!status || status === 'verified') ? 'not_offered' : 'seller_unavailable';
    }
    const left = freeStock(offer);
    if (left !== null && left <= 0) return 'sold_out';
    // A large request must not turn a cosmetic without a single approved piece into a stock error.
    if (lots === null)
      return quantity > 1 && plan(offer.id, 1) !== null ? 'not_enough_stock' : 'not_offered';
    if (left !== null && left < quantity) return 'not_enough_stock';
    return null;
  }

  const byId = new Map(offers.map((o) => [o.marketOfferId, o]));
  const checked = new Map(
    lines.map(({ marketOfferId: id, quantity }) => {
      const offer = byId.get(id);
      const shown = !!offer && visible.has(offer.id);
      const lots = shown ? plan(offer.id, quantity) : undefined;
      const reason = reasonFor(offer, quantity, lots);
      return [id, { offer, offered: shown && reason !== 'not_offered', lots, reason }];
    }),
  );
  return { market, checked };
}

/** The chosen time while the salon is still open then; a passed or closed time is not. */
async function possiblePickup(db: Db, location: Offer['location'], at: Date) {
  try {
    await pickupTimes(db, location, at);
    return at.toISOString();
  } catch (error) {
    if (error instanceof AppException) return null;
    throw error;
  }
}

async function calculate(db: Db, basket: BasketRow) {
  const { market, checked } = await checkOffers(db, basket.personId, basket.items);
  const groups = new Map<string, { item: MarketBasketItem; offer: Offer; lots?: Plan | null }[]>();
  const unavailable: MarketBasketResponse['unavailable'] = [];
  for (const item of basket.items) {
    const { offer, lots, reason } = checked.get(item.marketOfferId)!;
    if (reason || !offer) {
      unavailable.push({
        marketOfferId: item.marketOfferId,
        name: item.name,
        salon: item.salonName,
        quantity: item.quantity,
        reason: reason ?? 'not_offered',
      });
      continue;
    }
    const group = groups.get(offer.locationId) ?? [];
    group.push({ item, offer, lots });
    groups.set(offer.locationId, group);
  }
  const parts: MarketBasketResponse['parts'] = [];
  for (const [locationId, rows] of groups) {
    const { location } = rows[0]!.offer;
    const chosen = basket.pickups.find((p) => p.locationId === locationId)?.pickupAt;
    const at = chosen ? await possiblePickup(db, location, chosen) : null;
    const items = rows.map(({ item, offer }) => ({
      marketOfferId: offer.marketOfferId,
      catalogProductId: offer.catalogProductId,
      name: offer.name,
      variantLabel: offer.variantLabel,
      brand: offer.catalogProduct?.brand ?? null,
      photoId: offer.variantPhotoId ?? offer.catalogProduct?.photo?.id ?? null,
      seller: offer.sellerOffer!.sellerLocation.seller.name,
      checkoutSeller: sellerForCheckout(offer.sellerOffer),
      quantity: item.quantity,
      priceGrosze: offer.priceGrosze,
      previousPriceGrosze:
        item.currency === offer.currency && item.priceGrosze !== offer.priceGrosze
          ? item.priceGrosze
          : null,
      totalGrosze: offer.priceGrosze * item.quantity,
    }));
    parts.push({
      salon: {
        slug: location.slug,
        name: location.name,
        addressLine: location.addressLine,
        postalCode: location.postalCode,
        city: location.city,
      },
      pickup: { at, timezone: location.timezone, lapsed: !!chosen && !at },
      items,
      subtotalGrosze: items.reduce((sum, i) => sum + i.totalGrosze, 0),
    });
  }
  const view = {
    revision: basket.revision,
    country: COUNTRY,
    currency: market?.currency ?? null,
    parts,
    unavailable,
    totalGrosze: parts.reduce((sum, p) => sum + p.subtotalGrosze, 0),
  };
  // Everything the client agrees to. Names and pictures may change without asking again.
  const hash = hashToken(
    JSON.stringify([
      view.currency,
      [...groups].map(([locationId, rows], index) => [
        locationId,
        Object.values(parts[index]!.salon).slice(2),
        parts[index]!.pickup.at,
        rows.map(({ item, offer }) => [
          item.marketOfferId,
          offer.sellerOffer!.sellerId,
          sellerForCheckout(offer.sellerOffer),
          offer.catalogProductId,
          offer.sellerOffer!.variantId,
          offer.variantLabel,
          item.quantity,
          offer.priceGrosze,
        ]),
      ]),
      unavailable.map((u) => [u.marketOfferId, u.quantity, u.reason]),
    ]),
  );
  const lines = [...groups.values()].flatMap((rows, index) =>
    rows.map((row) => ({ ...row, pickupAt: parts[index]!.pickup.at })),
  );
  return { view, hash, market, lines };
}

/**
 * The basket as it is now, `lines` being what can be ordered and from which LOTs. Starts a new
 * calculation if the terms changed or a previous confirmation ran out.
 */
export async function current(db: Db, personId: string) {
  const row = await db.marketBasket.findUnique({ where: { personId }, include: basketRows });
  if (!row) return null;
  const { view, hash, market, lines } = await calculate(db, row);
  let { calculationVersion: version, expiresAt, confirmedAt } = row;
  if (!row.items.length) {
    version = expiresAt = confirmedAt = null;
  } else if (
    !version ||
    hash !== row.calculationHash ||
    !expiresAt ||
    (confirmedAt && expiresAt <= new Date())
  ) {
    version = randomUUID();
    expiresAt = new Date(Date.now() + CALCULATION_MS);
    confirmedAt = null;
  } else if (expiresAt <= new Date()) {
    // The full calculation just matched. Renew the unconfirmed quote under the same version.
    expiresAt = new Date(Date.now() + CALCULATION_MS);
  }
  if (version !== row.calculationVersion || expiresAt !== row.expiresAt)
    await db.marketBasket.update({
      where: { personId },
      data: {
        calculationVersion: version,
        calculationHash: version && hash,
        expiresAt,
        confirmedAt,
      },
    });
  const basket: MarketBasketResponse = {
    ...view,
    calculation:
      version && expiresAt
        ? { version, expiresAt: expiresAt.toISOString(), confirmed: !!confirmedAt }
        : null,
  };
  return { basket, market, lines };
}

const latest = async (db: Db, personId: string) => (await current(db, personId))!.basket;

/** Creates the basket if needed and keeps other requests of this client out of it. */
export async function lock(db: Db, personId: string) {
  await db.$queryRaw`INSERT INTO market_basket (person_id, updated_at)
    VALUES (${personId}::uuid, now())
    ON CONFLICT (person_id) DO UPDATE SET person_id = EXCLUDED.person_id RETURNING person_id`;
  return db.marketBasket.findUniqueOrThrow({ where: { personId }, include: basketRows });
}

export const touch = (db: Db, personId: string) =>
  db.marketBasket.update({ where: { personId }, data: { revision: { increment: 1 } } });

/** Refused only after commit: the fresh calculation sent with the refusal must be kept. */
export async function settleBasket<T extends Reply>(
  db: PrismaService,
  work: (tx: Db) => Promise<T>,
) {
  const { conflict, ...reply } = await db.$transaction(work, TRANSACTION);
  if (conflict) {
    const { basket } = reply;
    throw new AppException(409, conflict.code, conflict.message, undefined, { basket });
  }
  return reply;
}
const settle = async (db: PrismaService, work: (tx: Db) => Promise<Reply>) =>
  (await settleBasket(db, work)).basket;

export function readBasket(db: PrismaService, personId: string): Promise<MarketBasketResponse> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT person_id FROM market_basket
      WHERE person_id = ${personId}::uuid FOR UPDATE`;
    const found = await current(tx, personId);
    if (found) return found.basket;
    // Looking at an empty basket does not create one.
    const { market } = await checkOffers(tx, personId, []);
    return {
      revision: 0,
      country: COUNTRY,
      currency: market?.currency ?? null,
      parts: [],
      unavailable: [],
      totalGrosze: 0,
      calculation: null,
    };
  });
}

const snapshot = (offer: Offer) => ({
  locationId: offer.locationId,
  name: offer.name,
  salonName: offer.location.name,
  priceGrosze: offer.priceGrosze,
  currency: offer.currency!,
});

export function setBasketItem(
  db: PrismaService,
  personId: string,
  marketOfferId: string,
  { quantity, revision }: BasketItemInput,
) {
  return settle(db, async (tx) => {
    const basket = await lock(tx, personId);
    const reply = async (conflict?: Reply['conflict']): Promise<Reply> => ({
      basket: await latest(tx, personId),
      conflict,
    });
    const item = basket.items.find((i) => i.marketOfferId === marketOfferId);
    const before = item?.quantity ?? 0;
    // A repeated request whose first answer was lost.
    if (before === quantity) return reply();
    if (revision !== basket.revision) return reply(changed);
    const where = { personId_marketOfferId: { personId, marketOfferId } };
    if (quantity > before) {
      // Sales and holds lock the product for update. Keep its stock stable through the edit.
      await tx.$queryRaw`SELECT id FROM product WHERE market_offer_id = ${marketOfferId}::uuid FOR SHARE`;
      const { checked } = await checkOffers(tx, personId, [{ marketOfferId, quantity }]);
      const { offer, offered, reason } = checked.get(marketOfferId)!;
      // The same answer for an unknown offer and for a hidden one.
      if (!offer || !offered) throw notFound('Product');
      if (reason) return reply(outOfStock);
      if (!item && basket.items.length >= MAX_BASKET_ITEMS) return reply(full);
      await tx.marketBasketItem.upsert({
        where,
        create: { personId, marketOfferId, quantity, ...snapshot(offer) },
        update: { quantity },
      });
    } else if (quantity) {
      // Fewer pieces are always fine, even while there are still too many.
      await tx.marketBasketItem.update({ where, data: { quantity } });
    } else {
      await tx.marketBasketItem.delete({ where });
      const { locationId } = item!;
      if (!basket.items.some((i) => i !== item && i.locationId === locationId))
        await tx.marketBasketPickup.deleteMany({ where: { personId, locationId } });
    }
    await touch(tx, personId);
    return reply();
  });
}

export function setBasketPickup(
  db: PrismaService,
  personId: string,
  slug: string,
  input: BasketPickupInput,
) {
  const pickupAt = new Date(input.pickupAt);
  return settle(db, async (tx) => {
    const basket = await lock(tx, personId);
    const location = await tx.location.findFirst({
      where: {
        slug: slug.toLowerCase(),
        id: { in: basket.items.map((i) => i.locationId) },
        onlineBookingEnabled: true,
        ...channelOpen('market'),
        shopPaused: false,
        shopFulfillment: { has: 'pickup_at_salon' },
      },
    });
    if (!location) throw notFound('Shop');
    const locationId = location.id;
    const before = basket.pickups.find((p) => p.locationId === locationId);
    if (before?.pickupAt.getTime() !== pickupAt.getTime()) {
      if (input.revision !== basket.revision)
        return { basket: await latest(tx, personId), conflict: changed };
      await pickupTimes(tx, location, pickupAt);
      await tx.marketBasketPickup.upsert({
        where: { personId_locationId: { personId, locationId } },
        create: { personId, locationId, pickupAt },
        update: { pickupAt },
      });
      await touch(tx, personId);
    }
    return { basket: await latest(tx, personId) };
  });
}

/** The client agrees to exactly this calculation: prices, quantities and pickup times. */
export function confirmBasket(
  db: PrismaService,
  personId: string,
  { version }: BasketConfirmInput,
) {
  return settle(db, async (tx) => {
    await lock(tx, personId);
    const { basket, lines } = (await current(tx, personId))!;
    const { calculation } = basket;
    if (calculation?.version !== version) return { basket, conflict: changed };
    if (calculation.confirmed) return { basket };
    if (!basket.parts.length)
      return {
        basket,
        conflict: { code: 'BASKET_EMPTY', message: 'Nothing in the basket can be ordered now' },
      };
    if (basket.parts.some((p) => !p.pickup.at))
      return {
        basket,
        conflict: { code: 'PICKUP_TIME_REQUIRED', message: 'Choose a pickup time in every salon' },
      };
    if (basket.parts.some((p) => p.subtotalGrosze > INT32_MAX))
      return {
        basket,
        conflict: { code: 'ORDER_TOO_LARGE', message: 'Order total exceeds limit' },
      };
    // Rewritten together: up to 50 separate updates would be slow.
    await tx.marketBasketItem.deleteMany({
      where: { personId, marketOfferId: { in: lines.map((l) => l.item.marketOfferId) } },
    });
    await tx.marketBasketItem.createMany({
      data: lines.map(({ item, offer }) => ({ ...item, ...snapshot(offer) })),
    });
    const now = Date.now();
    await tx.marketBasket.update({
      where: { personId },
      data: { confirmedAt: new Date(now), expiresAt: new Date(now + CALCULATION_MS) },
    });
    // The basket lock does not stop a salon from changing an offer while we save the lines.
    const fresh = await latest(tx, personId);
    return fresh.calculation?.version === version
      ? { basket: fresh }
      : { basket: fresh, conflict: changed };
  });
}

/**
 * Takes a guest basket over at sign-in. Every offer ends up once, with the larger of the two
 * quantities, so a basket that is already here does not double. The device keeps its basket until
 * it gets an answer; repeating the request with the same `mergeId` changes nothing.
 */
export function mergeBasket(
  db: PrismaService,
  personId: string,
  { mergeId, items }: BasketMergeInput,
): Promise<MergedMarketBasketResponse> {
  const requestHash = hashToken(
    JSON.stringify(items.map((i) => i.marketOfferId + ':' + i.quantity).sort()),
  );
  return db.$transaction(async (tx) => {
    const basket = await lock(tx, personId);
    const key = { personId, mergeId };
    const done = await tx.marketBasketMerge.findUnique({ where: { personId_mergeId: key } });
    if (done) {
      if (done.requestHash !== requestHash)
        throw new AppException(
          422,
          'IDEMPOTENCY_KEY_REUSED',
          'This mergeId was used for a different basket',
        );
      return {
        basket: await latest(tx, personId),
        skipped: skippedOffers.parse(done.skipped),
      };
    }
    const { checked } = await checkOffers(tx, personId, items);
    const skipped: SkippedOffers = [];
    let count = basket.items.length;
    let edited = false;
    for (const { marketOfferId, quantity } of items) {
      const mine = basket.items.find((i) => i.marketOfferId === marketOfferId);
      if (mine && mine.quantity >= quantity) continue;
      const { offer, offered } = checked.get(marketOfferId)!;
      if (!offer || !offered) {
        skipped.push({ marketOfferId, reason: 'not_offered' });
        continue;
      }
      if (mine) {
        await tx.marketBasketItem.update({
          where: { personId_marketOfferId: { personId, marketOfferId } },
          data: { quantity },
        });
      } else if (count >= MAX_BASKET_ITEMS) {
        skipped.push({ marketOfferId, reason: 'basket_full' });
        continue;
      } else {
        // Sold out or too many: kept, and shown with the reason.
        await tx.marketBasketItem.create({
          data: { personId, marketOfferId, quantity, ...snapshot(offer) },
        });
        count += 1;
      }
      edited = true;
    }
    if (edited) await touch(tx, personId);
    await tx.marketBasketMerge.deleteMany({
      where: { personId, createdAt: { lt: new Date(Date.now() - MERGE_MEMORY_MS) } },
    });
    await tx.marketBasketMerge.create({ data: { ...key, requestHash, skipped } });
    return { basket: await latest(tx, personId), skipped };
  });
}

/** A company erases its client: its salons' offers and pickup times leave the client's basket. */
export async function forgetBasketPart(tx: Db, email: string, organizationId: string) {
  const person = await tx.person.findUnique({
    where: { email: email.toLowerCase() },
    select: { id: true },
  });
  if (!person) return;
  const personId = person.id;
  await tx.$queryRaw`SELECT person_id FROM market_basket
    WHERE person_id = ${personId}::uuid FOR UPDATE`;
  const locations = await tx.location.findMany({
    where: { organizationId },
    select: { id: true },
  });
  const where = { personId, locationId: { in: locations.map((l) => l.id) } };
  const { count } = await tx.marketBasketItem.deleteMany({ where });
  await tx.marketBasketPickup.deleteMany({ where });
  if (!count) return;
  if (await tx.marketBasketItem.count({ where: { personId } })) await touch(tx, personId);
  else await tx.marketBasket.delete({ where: { personId } });
}
