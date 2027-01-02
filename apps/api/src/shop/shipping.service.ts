import { keepAccount } from '../client/client-session';
import { lockPublication } from '../common/platform-access';
import { movement } from '../booking/sale-stock';
import { checkPicks } from './master-picks';
import { requireLots, restoreRemainingLots } from './cosmetic-stock';
import { Inject, Injectable } from '@nestjs/common';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { AppException, DeliveryTimeout, notFound } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { MembershipContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Locale, Location, Prisma } from '../generated/prisma/client';
import { MailService } from '../mail/mail.service';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { marketplaceWhere } from './shop.service';
import {
  countrySettingsAt,
  matchesMarket,
  requireMatchingMarket,
  requirePurchaseMarket,
} from './country-settings';
import { heldQuantities, markHeld } from './put-aside';
import { expiresAt } from './reservations.service';
import { codeSubject, queueOrderMail } from './shipping-mail';
import { alertAboutOrder } from '../staff-alerts/order-alerts';
import type { z } from 'zod';
import { refuseUnseenTax } from '../reports/sales-tax-added';
import { productTax, salesTaxHistory, taxOf, type productTaxSchema } from '../reports/sales-tax';
import { localToday } from '../scheduling/time';
import { checkShippingPrices } from './shipping-prices';
import { pickupTimes } from './pickup-times';
import type {
  PickupEdit,
  PickupInput,
  CodeInput,
  ShippingInput,
  ShippingAction,
} from './shipping.schemas';

const pictured = {
  variantPhotoId: true,
  catalogProduct: { select: { brand: true, photo: { select: { id: true } } } },
} as const;

export const orderRows = {
  location: {
    select: {
      id: true,
      country: true,
      name: true,
      timezone: true,
      slug: true,
      addressLine: true,
      postalCode: true,
      city: true,
      state: true,
    },
  },
  seller: { select: { name: true } },
  items: { orderBy: { productId: 'asc' }, include: { product: { select: pictured } } },
} satisfies Prisma.ShopOrderInclude;
export type Order = Prisma.ShopOrderGetPayload<{ include: typeof orderRows }>;
const unavailable = () => new AppException(409, 'OUT_OF_STOCK', 'Not enough available pieces');
const view = (o: Omit<Order, 'seller'>, contacts = true) => ({
  id: o.id,
  locationId: o.locationId,
  status: o.status,
  createdAt: o.createdAt.toISOString(),
  deliveredAt: o.deliveredAt?.toISOString() ?? null,
  cancelledAt: o.cancelledAt?.toISOString() ?? null,
  name: o.name,
  email: contacts ? o.email : null,
  phone: contacts ? o.phone : null,
  street: contacts ? o.street : null,
  postalCode: contacts ? o.postalCode : null,
  city: contacts ? o.city : null,
  country: o.country,
  originCountry: o.originCountry,
  destinationCountry: o.destinationCountry ?? o.country,
  shippingCurrency: o.shippingCurrency ?? o.currency,
  currency: o.currency,
  ...(o.pickupAt
    ? {
        paymentMethod: 'at_salon' as const,
        ...(o.pickupPaymentMethod && { pickupPaymentMethod: o.pickupPaymentMethod }),
        pickupAt: o.pickupAt.toISOString(),
        pickupTimezone: o.location.timezone,
        salonName: o.location.name,
      }
    : { paymentMethod: 'cod' as const }),
  shippingGrosze: o.shippingGrosze,
  totalGrosze: o.totalGrosze,
  carrier: o.carrier,
  trackingNumber: o.trackingNumber,
  items: o.items.map(({ productId, name, unitPriceGrosze, currency, quantity, product }) => ({
    productId,
    name,
    unitPriceGrosze,
    currency: currency ?? o.currency,
    quantity,
    photoId: product?.variantPhotoId ?? product?.catalogProduct?.photo?.id ?? null,
  })),
});

type Taxed = Pick<
  Order,
  'id' | 'status' | 'pickupAt' | 'totalGrosze' | 'productTaxGrosze' | 'productTaxRate'
> & { location: { id: string; country: string; timezone: string } };

/**
 * Adds the sales tax to orders collected at salons in the USA: what was taken, or what it would be
 * today. The products of such an order are its whole sum, there is no delivery.
 */
async function withTax<T extends { id: string }>(
  db: Prisma.TransactionClient,
  orders: Taxed[],
  views: T[],
): Promise<(T & { salesTax?: z.infer<typeof productTaxSchema> })[]> {
  const rates = new Map<string, number>();
  for (const { location } of orders) {
    if (rates.has(location.id)) continue;
    const history = await salesTaxHistory(db, location);
    if (history)
      rates.set(location.id, history(localToday(Date.now(), location.timezone)).productTaxRate);
  }
  if (!rates.size) return views;
  const byId = new Map(orders.map((o) => [o.id, o]));
  return views.map((row) => {
    const o = byId.get(row.id)!;
    const today = rates.get(o.location.id);
    if (today === undefined || !o.pickupAt || o.status === 'cancelled') return row;
    const delivered = o.status === 'delivered';
    // Handed over before the tax was here.
    if (delivered && o.productTaxRate === null) return row;
    const rate = delivered ? o.productTaxRate! : today;
    const tax = delivered ? o.productTaxGrosze : taxOf(o.totalGrosze, rate);
    return { ...row, salesTax: productTax(o.totalGrosze, rate, tax) };
  });
}

// Read holds only after locking the whole basket in the same order at checkout and handover.
export async function lockProducts(
  tx: Prisma.TransactionClient,
  locationId: string,
  ids: string[],
) {
  await tx.$queryRaw`SELECT id FROM product
    WHERE location_id = ${locationId}::uuid AND id = ANY(${ids}::uuid[])
    ORDER BY id FOR UPDATE`;
}

function checkExpectation(path: string, expected: string | undefined, actual: string) {
  if (expected !== undefined && expected !== actual) {
    const message = 'Value does not match the order market';
    throw new AppException(400, 'VALIDATION_ERROR', message, [{ path, message }]);
  }
}

/** What an order without a client's name is called. */
export const orderNumber = (id: string) => '#' + id.slice(0, 8).toUpperCase();

const STATUS_LINK_MS = 30 * 86_400_000;

/** Both guest checkout methods verify the same normalized email as client sign-in. */
export const owned = (personId: string, email: string): Prisma.ShopOrderWhereInput => ({
  OR: [{ personId }, { personId: null, email }],
});

export function ticket(order: Order) {
  const { name, slug, addressLine, postalCode, city } = order.location;
  const receipt = view(order);
  return {
    ...receipt,
    salonName: name,
    salonSlug: slug,
    salonAddress: [addressLine, postalCode, city].filter(Boolean).join(', '),
    items: receipt.items.map((row, index) => ({
      ...row,
      brand: order.items[index]?.product?.catalogProduct?.brand ?? null,
    })),
  };
}

type NewOrder = { id: string; email: string; locale: Locale; name?: string } & Omit<
  Prisma.ShopOrderUncheckedCreateInput,
  'name' | 'tokenHash' | 'locationId' | 'originCountry' | 'shippingCurrency'
>;

@Injectable()
export class ShippingService {
  constructor(
    private readonly db: PrismaService,
    private readonly access: LocationAccessService,
    private readonly mail: MailService,
    private readonly limiter: RateLimiterService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}
  private digest(value: string) {
    return createHmac('sha256', this.config.JWT_ACCESS_SECRET).update(value).digest('hex');
  }
  private token(id: string) {
    return this.digest('shipping-status:' + id);
  }
  /** The public status page of one salon's order. */
  url(id: string) {
    return new URL('/v1/public/shop/orders/' + this.token(id), this.config.APP_WEB_URL).href;
  }
  private salon(
    db: Prisma.TransactionClient,
    slug: string,
    method?: 'shipping' | 'pickup_at_salon',
  ) {
    return db.location.findFirst({
      where: {
        slug: slug.toLowerCase(),
        shopPaused: false,
        onlineBookingEnabled: true,
        ...(method ? { shopFulfillment: { has: method } } : {}),
      },
    });
  }
  async times(slug: string) {
    const location = await this.salon(this.db, slug, 'pickup_at_salon');
    if (!location) throw notFound('Shop');
    return pickupTimes(this.db, location);
  }
  async requestCode(slug: string, input: CodeInput, ip: string) {
    this.limiter.hit('shipping-code:ip:' + ip, 5, 600000);
    this.limiter.hit('shipping-code:email:' + input.email, 5, 3600000);
    const location = await this.salon(this.db, slug);
    if (!location) throw notFound('Shop');
    const code = String(randomInt(1000000)).padStart(6, '0');
    const key = { locationId: location.id, email: input.email };
    const expiresAt = new Date(Date.now() + 600000);
    const digest = this.digest(JSON.stringify([location.id, input.email, code]));
    await this.db.shopOrderCode.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    const replaced = await this.db.shopOrderCode.findUnique({ where: { locationId_email: key } });
    await this.db.shopOrderCode.upsert({
      where: { locationId_email: key },
      create: { ...key, digest, expiresAt },
      update: { digest, expiresAt },
    });
    const subject = codeSubject(input.locale);
    try {
      await this.mail.sendCode({
        to: input.email,
        subject,
        text: subject + ': ' + code,
        lang: input.locale,
      });
    } catch (error) {
      // No answer in time: the letter may still come, so its code stays the only valid one.
      if (error instanceof DeliveryTimeout) throw error;
      // A refused code gives way to the previous one, unless a newer code came meanwhile.
      const where = { ...key, digest };
      await (
        replaced
          ? this.db.shopOrderCode.updateMany({
              where,
              data: { digest: replaced.digest, expiresAt: replaced.expiresAt },
            })
          : this.db.shopOrderCode.deleteMany({ where })
      ).catch(() => undefined);
      throw error;
    }
    return { expiresAt: expiresAt.toISOString() };
  }
  async create(
    slug: string,
    input: ShippingInput | PickupInput,
    identity: { email: string; code: string } | { email: string; personId: string },
    ip: string,
    mobile = false,
  ) {
    this.limiter.hit('shipping-order:ip:' + ip, 5, 600000);
    if ('code' in identity) this.limiter.hit('shipping-verify:' + identity.email, 5, 600000);
    const order = await this.db.$transaction(async (tx) => {
      if ('personId' in identity) await keepAccount(tx, identity.email);
      const pickupAt = 'pickupAt' in input ? new Date(input.pickupAt) : null;
      const location = await this.salon(tx, slug, pickupAt ? 'pickup_at_salon' : 'shipping');
      if (!location) throw notFound('Shop');
      if ('code' in identity) {
        const used = await tx.shopOrderCode.deleteMany({
          where: {
            locationId: location.id,
            email: identity.email,
            digest: this.digest(JSON.stringify([location.id, identity.email, identity.code])),
            expiresAt: { gt: new Date() },
          },
        });
        if (!used.count)
          throw new AppException(400, 'INVALID_CODE', 'Invalid or expired order code');
      }
      const market = await requirePurchaseMarket(tx, location.id);
      // The tariff and pickup point belong to the location read above, even if it
      // changed markets between that read and the purchase settings lookup.
      if (!matchesMarket(location, market))
        throw new AppException(409, 'MARKET_UNAVAILABLE', 'Shop market changed');
      // Neither a delivery address nor a pickup point overrides the buyer's saved market.
      if ('personId' in identity) {
        const saved = await tx.clientMarket.findUnique({
          where: { personId: identity.personId },
          select: { country: true },
        });
        if (saved && saved.country !== market.countryCode) throw notFound('Product');
      }
      checkExpectation('country', input.country, market.countryCode);
      checkExpectation('originCountry', input.originCountry, location.country);
      checkExpectation('destinationCountry', input.destinationCountry, market.countryCode);
      checkExpectation('currency', input.currency, market.currency);
      checkExpectation('shippingCurrency', input.shippingCurrency, location.currency);
      if ('street' in input && !new RegExp(market.postalCodePattern).test(input.postalCode))
        throw new AppException(400, 'VALIDATION_ERROR', 'Invalid postal code');
      // Resolve server-issued offer references before locking the underlying products.
      // A single order cannot mix channels, even for the same product.
      const refs = input.items.map((item) => item.productId);
      const offers = await tx.product.findMany({
        where: { locationId: location.id, marketOfferId: { in: refs } },
        select: { id: true },
      });
      const source = offers.length ? 'market' : 'salon';
      if (offers.length && offers.length !== refs.length) throw notFound('Product');
      const productIds = offers.length ? offers.map((p) => p.id) : refs;
      if (source === 'market') await lockPublication(tx, [location.id]);
      await lockProducts(tx, location.id, productIds);
      if (pickupAt) await pickupTimes(tx, location, pickupAt);
      const products = await tx.product.findMany({
        where: {
          ...(source === 'market'
            ? await marketplaceWhere(tx)
            : { active: true, inSalonShop: true }),
          id: { in: productIds },
          locationId: location.id,
        },
        include: { sellerOffer: { select: { sellerId: true, variantId: true } } },
      });
      const byId = new Map(
        products.map((product) => [
          source === 'market' ? product.marketOfferId : product.id,
          product,
        ]),
      );
      if ('pickupAt' in input) {
        const picks = new Map<string, typeof products>();
        for (const line of input.items) {
          const product = byId.get(line.productId);
          if (!product) throw notFound('Product');
          if (
            line.expectedPriceGrosze !== undefined &&
            line.expectedPriceGrosze !== product.priceGrosze
          )
            throw new AppException(409, 'PRICE_CHANGED', 'Product price changed');
          if (!line.recommendationId) continue;
          if (source !== 'market' || !('personId' in identity)) throw notFound('Recommendation');
          const group = picks.get(line.recommendationId) ?? [];
          group.push(product);
          picks.set(line.recommendationId, group);
        }
        for (const [id, group] of picks)
          await checkPicks(tx, location.id, identity.email, id, group);
      }
      const held = await heldQuantities(tx, productIds);
      const items = [];
      for (const [index, row] of input.items.entries()) {
        const product = byId.get(row.productId);
        if (!product || (!pickupAt && product.courier === false)) throw notFound('Product');
        requireMatchingMarket(product, market);
        checkExpectation(`items.${index}.currency`, row.currency, market.currency);
        if (
          product.stockQuantity !== null &&
          product.stockQuantity - (held.get(product.id) ?? 0) < row.quantity
        )
          throw unavailable();
        const plan =
          source === 'market' && market.requireMarketCosmetics
            ? await requireLots(tx, product.id, row.quantity, market)
            : undefined;
        items.push({
          recommendationId: 'pickupAt' in input ? input.items[index]?.recommendationId : undefined,
          sellerId: product.sellerOffer?.sellerId,
          lotAllocations: plan ? { create: plan.parts } : undefined,
          productId: product.id,
          quantity: row.quantity,
          name: product.name,
          unitPriceGrosze: product.priceGrosze,
          currency: market.currency,
        });
      }
      const subtotal = items.reduce((sum, item) => sum + item.quantity * item.unitPriceGrosze, 0);
      const shippingGrosze =
        pickupAt ||
        (location.freeShippingFromGrosze !== null && subtotal >= location.freeShippingFromGrosze)
          ? 0
          : location.shippingPriceGrosze;
      if ('street' in input) checkShippingPrices(input, items, shippingGrosze);
      const totalGrosze = subtotal + shippingGrosze;
      if (totalGrosze > 2147483647)
        throw new AppException(400, 'ORDER_TOO_LARGE', 'Order total exceeds limit');
      const id = randomUUID();
      const personId = 'personId' in identity ? identity.personId : null;
      // An order of one salon is the only part of its client order (A21).
      await tx.clientOrder.create({ data: { id, personId } });
      const [sellerId, ...others] = new Set(items.map((item) => item.sellerId));
      const created = await this.insert(tx, location, {
        id,
        clientOrderId: id,
        sellerId: others.length ? undefined : sellerId,
        source,
        personId,
        email: identity.email,
        name: 'name' in input ? input.name : undefined,
        pickupAt,
        ...('street' in input
          ? {
              phone: input.phone,
              street: input.street,
              city: input.city,
              postalCode: input.postalCode,
            }
          : {}),
        locale: input.locale,
        country: market.countryCode,
        destinationCountry: 'street' in input ? input.country : location.country,
        currency: market.currency,
        shippingGrosze,
        totalGrosze,
        items: { create: items },
      });
      await markHeld(tx, productIds);
      await queueOrderMail(tx, created, location, this.url(id));
      return created;
    });
    const [taxed] = await withTax(this.db, [order], [mobile ? ticket(order) : view(order)]);
    if (mobile)
      return {
        ...taxed!,
        ...('code' in identity
          ? {
              ...(order.pickupAt && { editToken: this.digest('guest-pickup:' + order.id) }),
              statusToken: this.token(order.id),
            }
          : {}),
      };
    return taxed!;
  }
  /** Writes one salon's order as checked by the caller, who also queues its e-mails. */
  async insert(
    tx: Prisma.TransactionClient,
    location: Location,
    { name, ...data }: NewOrder,
  ): Promise<Order> {
    const contact = name
      ? { name }
      : await tx.customer.findFirst({
          where: {
            organizationId: location.organizationId,
            email: data.email,
            anonymizedAt: null,
            // The staff here may not see the clients of the company's other locations.
            OR: [
              { appointments: { some: { locationId: location.id } } },
              { organization: { locations: { every: { id: location.id } } } },
            ],
          },
          select: { name: true },
          orderBy: { updatedAt: 'desc' },
        });
    const order = await tx.shopOrder.create({
      data: {
        ...data,
        name: contact?.name ?? orderNumber(data.id),
        tokenHash: hashToken(this.token(data.id)),
        locationId: location.id,
        originCountry: location.country,
        shippingCurrency: location.currency,
      },
      include: orderRows,
    });
    await alertAboutOrder(
      tx,
      'shop.order_new',
      { ...order, number: orderNumber(order.id) },
      location,
    );
    return order;
  }
  async status(token: string) {
    const order = await this.db.shopOrder.findUnique({
      where: {
        tokenHash: hashToken(token),
        createdAt: { gt: new Date(Date.now() - STATUS_LINK_MS) },
      },
      include: orderRows,
    });
    if (!order) throw notFound('Order');
    const { salonName, salonAddress } = ticket(order);
    const [taxed] = await withTax(this.db, [order], [view(order, false)]);
    return {
      ...taxed!,
      salonName,
      ...(order.pickupAt ? { salonAddress } : {}),
    };
  }
  async mine(personId: string, email: string, mobile = false) {
    const orders = await this.db.shopOrder.findMany({
      where: owned(personId, email),
      include: orderRows,
      orderBy: { createdAt: 'desc' },
    });
    return {
      orders: await withTax(
        this.db,
        orders,
        orders.map((o) => (mobile ? ticket(o) : view(o))),
      ),
    };
  }
  async editPickup(
    orderId: string,
    edit: PickupEdit,
    actor: { personId: string; email: string } | { editToken: string },
  ) {
    // UUID paths accept both cases. Guest tokens use the spelling returned by PostgreSQL.
    const id = orderId.toLowerCase();
    const guest = 'editToken' in actor;
    if (guest && actor.editToken !== this.digest('guest-pickup:' + id)) throw notFound('Order');
    const scope = guest ? { personId: null } : owned(actor.personId, actor.email);
    return this.db.$transaction(async (tx) => {
      const where = { id, ...scope, pickupAt: { not: null } };
      const found = await tx.shopOrder.findFirst({ where, select: { id: true } });
      if (!found) throw notFound('Order');
      await tx.$queryRaw`SELECT id FROM shop_order WHERE id=${id}::uuid FOR UPDATE`;
      const order = await tx.shopOrder.findFirst({ where, include: { location: true } });
      if (!order || !order.pickupAt) throw notFound('Order');
      const location = order.location;
      if (
        !['new', 'accepted'].includes(order.status) ||
        expiresAt(order.pickupAt, location) <= Date.now()
      )
        throw new AppException(409, 'INVALID_ORDER_STATUS', 'Pickup is closed');
      if ('pickupAt' in edit) {
        if (!location.onlineBookingEnabled || !location.shopFulfillment.includes('pickup_at_salon'))
          throw notFound('Shop');
        await pickupTimes(tx, location, new Date(edit.pickupAt));
      }
      if ('status' in edit) return ticket(await this.cancelForClient(tx, id, location));
      const updated = await tx.shopOrder.update({
        where: { id },
        data: edit,
        include: orderRows,
      });
      return (await withTax(tx, [updated], [ticket(updated)]))[0]!;
    });
  }

  /** The client gives the order up: its pieces are free and the salon is told. The row is locked. */
  async cancelForClient(
    tx: Prisma.TransactionClient,
    id: string,
    location: Location,
  ): Promise<Order> {
    const updated = await tx.shopOrder.update({
      where: { id },
      data: { status: 'cancelled', cancelledAt: new Date() },
      include: orderRows,
    });
    await queueOrderMail(tx, updated, location, this.url(id));
    const number = orderNumber(id);
    await alertAboutOrder(tx, 'shop.order_cancelled', { ...updated, number }, location);
    return updated;
  }

  async list(m: MembershipContext, locationId: string) {
    await this.access.readable(m, locationId);
    const { location, items } = orderRows;
    const orders = await this.db.shopOrder.findMany({
      where: { locationId },
      include: { location, items: { orderBy: items.orderBy } },
      orderBy: { createdAt: 'desc' },
    });
    // The same few products are in thousands of orders: read each picture once.
    const ids = new Set(orders.flatMap((o) => o.items.flatMap((i) => i.productId ?? [])));
    const products = await this.db.product.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, ...pictured },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    return {
      orders: await withTax(
        this.db,
        orders,
        orders.map((o) =>
          view(
            {
              ...o,
              items: o.items.map((i) => ({ ...i, product: byId.get(i.productId ?? '') ?? null })),
            },
            m.permissions.viewClientContacts,
          ),
        ),
      ),
    };
  }
  async change(
    m: MembershipContext,
    userId: string,
    locationId: string,
    id: string,
    input: ShippingAction,
  ) {
    const { totalGrosze: seen, ...action } = { totalGrosze: undefined, ...input };
    const location = await this.access.writable(m, locationId, 'manageShop');
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM shop_order WHERE id=${id}::uuid AND location_id=${locationId}::uuid FOR UPDATE`;
      const order = await tx.shopOrder.findFirst({ where: { id, locationId }, include: orderRows });
      if (!order) throw notFound('Order');
      const previous = order.pickupAt
        ? {
            accepted: ['new'],
            shipped: [],
            delivered: ['new', 'accepted'],
            cancelled: ['new', 'accepted'],
          }
        : {
            accepted: ['new'],
            shipped: ['accepted'],
            delivered: ['shipped'],
            cancelled: ['new', 'accepted', 'shipped'],
          };
      if (!previous[action.status].includes(order.status))
        throw new AppException(409, 'INVALID_ORDER_STATUS', 'Invalid order transition');
      if (action.status === 'delivered' && action.pickupPaymentMethod && !order.pickupAt)
        throw new AppException(400, 'VALIDATION_ERROR', 'A courier order cannot be paid at pickup');
      // An undelivered return must be inspected before releasing its hold.
      if (
        action.status === 'cancelled' &&
        order.status === 'shipped' &&
        (await tx.shopReturn.findFirst({
          where: { orderId: id, status: { not: 'rejected' } },
          select: { id: true },
        }))
      )
        throw new AppException(409, 'RETURN_PENDING', 'Resolve the return first');
      // The expiry job may not have cancelled this pickup yet: do not invite the client to a
      // closed one. A client already at the counter can still be served.
      if (
        order.pickupAt &&
        action.status === 'accepted' &&
        expiresAt(order.pickupAt, location) <= Date.now()
      )
        throw new AppException(409, 'INVALID_ORDER_STATUS', 'Pickup is closed');
      // Collected and paid at the salon: in the USA with the sales tax of today.
      const taxes =
        order.pickupAt && action.status === 'delivered'
          ? await salesTaxHistory(tx, location)
          : null;
      const rate = taxes && taxes(localToday(Date.now(), location.timezone)).productTaxRate;
      const tax = {
        productTaxRate: rate,
        productTaxGrosze: taxOf(order.totalGrosze, rate ?? 0),
      };
      await refuseUnseenTax(tx, userId, tax.productTaxGrosze, seen);
      if (seen !== undefined && seen !== order.totalGrosze + tax.productTaxGrosze)
        throw new AppException(409, 'PRICE_CHANGED', 'The sum to pay changed');
      // As at the till, claim the reservation before counting other holds.
      // A failed sale rolls back the status and restores all holds with it.
      const changed = await tx.shopOrder.update({
        where: { id },
        data: {
          ...action,
          ...(action.status === 'shipped' ? { shippedAt: new Date() } : {}),
          ...(action.status === 'delivered' ? { deliveredAt: new Date(), ...tax } : {}),
          ...(action.status === 'cancelled' ? { cancelledAt: new Date() } : {}),
        },
        include: orderRows,
      });
      const market =
        order.source === 'market' && (action.status === 'delivered' || action.status === 'shipped')
          ? await countrySettingsAt(tx, order.country, new Date())
          : null;
      if (
        action.status === 'delivered' ||
        (action.status === 'shipped' && market?.requireMarketCosmetics)
      ) {
        const ids = order.items.map((item) => {
          if (!item.productId) throw notFound('Product');
          return item.productId;
        });
        await lockProducts(tx, locationId, ids);
        const held = await heldQuantities(tx, ids);
        const products = await tx.product.findMany({ where: { locationId, id: { in: ids } } });
        const byId = new Map(products.map((product) => [product.id, product]));
        for (const item of order.items) {
          const product = item.productId && byId.get(item.productId);
          if (!product) throw notFound('Product');
          const plan = market?.requireMarketCosmetics
            ? await requireLots(tx, product.id, item.quantity, market, {
                order,
                orderItemId: item.id,
              })
            : undefined;
          if (action.status === 'shipped') continue;
          const stockTaken = product.stockQuantity !== null;
          if (product.stockQuantity !== null) {
            const left = product.stockQuantity - item.quantity;
            if (left < (held.get(product.id) ?? 0)) throw unavailable();
            await tx.product.update({ where: { id: product.id }, data: { stockQuantity: left } });
            await restoreRemainingLots(tx, product.id, plan);
            await movement(tx, product.id, 'sale', -item.quantity, left, userId);
          }
          await tx.productSale.create({
            data: {
              locationId,
              productId: product.id,
              name: item.name,
              quantity: item.quantity,
              unitPriceGrosze: item.unitPriceGrosze,
              country: order.country,
              currency: order.currency,
              marketSource: 'order',
              // Do not mix a new cost currency into a previously agreed order.
              unitCostGrosze:
                product.currency === order.currency ? product.purchasePriceGrosze : null,
              stockTaken,
              createdByUserId: userId,
              // One moment for both, so the reports and the till put them on the same day.
              createdAt: changed.deliveredAt ?? undefined,
              orderItem: { connect: { id: item.id } },
            },
          });
        }
      }
      await queueOrderMail(tx, changed, location, this.url(changed.id));
      const shown = view(changed, m.permissions.viewClientContacts);
      return (await withTax(tx, [changed], [shown]))[0]!;
    });
  }
}
