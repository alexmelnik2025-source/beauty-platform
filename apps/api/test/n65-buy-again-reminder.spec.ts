import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { BUY_AGAIN, isMarketing, takeMarketingTurn } from '../src/booking/marketing-limit';
import { OutboxService } from '../src/booking/outbox.service';
import { RebookReminderService } from '../src/booking/rebook-reminder.service';
import { APP_CONFIG, type AppConfig } from '../src/config/config';
import { Locale } from '../src/generated/prisma/client';
import { buyAgainMail, type BuyAgainPayload, renderBuyAgain } from '../src/shop/buy-again-reminder';
import { createTestApp, resetState, signUp, type TestContext } from './helpers';
import { clientLogin, createOffer, openSalon, type Salon } from './market-fixture';

/** N65: the client's own rhythm from the third purchase, one advertising message in 30 days. */
const DAY = 86_400_000;
const EMAIL = 'anna@example.com';
let ctx: TestContext;
let salon: Salon;
let paste: Awaited<ReturnType<typeof createOffer>>;
let anna: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await openSalon(ctx, await signUp(ctx, 'owner@example.com'), 'North');
  await rules(true);
  paste = await createOffer(ctx, salon, 'Paste', 4200);
  anna = await card(EMAIL);
});

const rules = (marketingRules: boolean) =>
  ctx.prisma.location.update({
    where: { id: salon.locationId },
    // The hours of the day are N13's own test.
    data: { marketingRules, marketingFromHour: 0, marketingToHour: 24 },
  });
const card = async (email: string, granted = true) =>
  (
    await ctx.prisma.customer.create({
      data: {
        organizationId: salon.orgId,
        name: 'Anna',
        phone: '+48600700' + String(100 + email.length),
        email,
        consents: { create: { type: 'marketing', granted, version: 'v1' } },
      },
    })
  ).id;
const ago = (days: number) => new Date(Date.now() - days * DAY - 3_600_000);
const counter = (days: number, productId = paste.id, customerId = anna) =>
  ctx.prisma.counterSale.create({
    data: {
      locationId: salon.locationId,
      customerId,
      paymentMethod: 'cash',
      createdByUserId: salon.owner.userId,
      createdAt: ago(days),
      lines: {
        create: {
          locationId: salon.locationId,
          productId,
          name: 'Paste',
          quantity: 1,
          unitPriceGrosze: 1000,
          createdAt: ago(days),
        },
      },
    },
  });
const order = (days: number, productId = paste.id) =>
  ctx.prisma.shopOrder.create({
    data: {
      locationId: salon.locationId,
      tokenHash: 'order-' + days,
      status: 'delivered',
      name: 'Anna',
      email: EMAIL,
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: 0,
      totalGrosze: 1000,
      createdAt: ago(days + 2),
      deliveredAt: ago(days),
      items: { create: { productId, name: 'Paste', unitPriceGrosze: 1000, quantity: 1 } },
    },
    include: { items: true },
  });
/** Three purchases four weeks apart, the last `days` ago. */
async function regular(days = 28) {
  await counter(days + 56);
  await order(days + 28);
  await counter(days);
}
const run = () => ctx.app.get(RebookReminderService).run();
const queue = () => ctx.prisma.notificationOutbox.findMany({ where: { type: BUY_AGAIN } });
const mail = (payload: unknown, now?: Date) =>
  buyAgainMail(ctx.prisma, ctx.app.get<AppConfig>(APP_CONFIG), payload as BuyAgainPayload, now);

it('reminds once after the client’s usual break, with today’s price and a way out', async () => {
  await regular();
  expect(await run()).toBe(1);
  expect(await run()).toBe(0);
  const [row] = await queue();
  expect(row!.payload).toEqual({
    customerId: anna,
    productId: paste.id,
    locationId: salon.locationId,
  });
  // The price is read when the message goes, not when it is queued.
  await ctx.prisma.product.update({ where: { id: paste.id }, data: { priceGrosze: 4400 } });
  const [message] = (await mail(row!.payload))!;
  expect(message).toMatchObject({ to: EMAIL, subject: 'Paste: kupić ponownie?' });
  expect(message!.text).toMatch(/4 tygodnie.*44,00\szł/);
  expect(message!.text).toContain(`/pl/u/${anna}.`);
});

it('says nothing before the third purchase, before the break is over or long after it', async () => {
  await counter(56);
  await counter(28);
  expect(await run()).toBe(0);
  await counter(0);
  expect(await run()).toBe(0);
  await ctx.prisma.counterSale.deleteMany();
  await ctx.prisma.productSale.deleteMany();
  await regular(20);
  expect(await run()).toBe(0);
  await ctx.prisma.counterSale.deleteMany();
  await ctx.prisma.productSale.deleteMany();
  await ctx.prisma.shopOrder.deleteMany();
  await regular(40);
  expect(await run()).toBe(0);
});

it('does not count a cancelled sale or a returned order', async () => {
  await regular();
  const returned = await ctx.prisma.shopOrder.findFirstOrThrow({ include: { items: true } });
  const claim = await ctx.prisma.shopReturn.create({
    data: {
      orderId: returned.id,
      requestId: returned.id,
      kind: 'withdrawal',
      items: { create: { orderItemId: returned.items[0]!.id, quantity: 1 } },
    },
  });
  expect(await run()).toBe(0);
  await ctx.prisma.shopReturn.update({ where: { id: claim.id }, data: { status: 'rejected' } });
  await ctx.prisma.counterSale.updateMany({ data: { cancelledAt: new Date() } });
  expect(await run()).toBe(0);
  await ctx.prisma.counterSale.updateMany({ data: { cancelledAt: null } });
  expect(await run()).toBe(1);
});

it('needs the consent, the client’s switch, the salon’s rules and a product on sale — also when it goes', async () => {
  await regular();
  const consent = (granted: boolean) =>
    ctx.prisma.consentRecord.create({
      data: { customerId: anna, type: 'marketing', granted, version: 'v1' },
    });
  const auth = await clientLogin(ctx, EMAIL);
  const turn = (reminders: boolean) =>
    ctx.http().put('/v1/client/cosmetics/reminders').set(auth).send({ reminders }).expect(200);
  const stock = (stockQuantity: number | null) =>
    ctx.prisma.product.update({ where: { id: paste.id }, data: { stockQuantity } });
  const off = [
    [() => consent(false), () => consent(true)],
    [() => turn(false), () => turn(true)],
    [() => rules(false), () => rules(true)],
    [() => stock(0), () => stock(null)],
  ] as const;
  for (const [no, yes] of off) {
    await no();
    expect(await run()).toBe(0);
    await yes();
  }
  expect(await run()).toBe(1);
  const [row] = await queue();
  for (const [no, yes] of off) {
    await no();
    expect(await mail(row!.payload)).toBeNull();
    await yes();
  }
  expect(await mail(row!.payload)).toHaveLength(1);
  // Bought in the meantime: the reminder is out of date.
  await counter(0);
  expect(await mail(row!.payload)).toBeNull();
});

it('takes the client’s one advertising turn in 30 days and waits for it', async () => {
  expect(isMarketing(BUY_AGAIN)).toBe(true);
  await regular();
  const before = new Date(Date.now() - 10 * DAY);
  await ctx.prisma.customer.update({ where: { id: anna }, data: { lastMarketingAt: before } });
  expect(await run()).toBe(1);
  const [row] = await queue();
  expect(row!.nextAttemptAt.getTime()).toBe(before.getTime() + 30 * DAY);
  expect(await takeMarketingTurn(ctx.prisma, row!)).toEqual(row!.nextAttemptAt);
  await ctx.prisma.customer.update({ where: { id: anna }, data: { lastMarketingAt: null } });
  // Two at the same moment: only one goes.
  const other = { ...row!, id: salon.orgId };
  const turns = await Promise.all([
    takeMarketingTurn(ctx.prisma, row!),
    takeMarketingTurn(ctx.prisma, other),
  ]);
  expect(turns.filter((at) => at === null)).toHaveLength(1);
});

it('goes out through the queue, and the next one waits 30 days', async () => {
  const wax = await createOffer(ctx, salon, 'Wax', 3800);
  await regular();
  for (const days of [90, 60, 30]) await counter(days, wax.id);
  expect(await run()).toBe(2);
  const outbox = ctx.app.get(OutboxService);
  await Promise.all([outbox.drain(), outbox.drain()]);
  expect(ctx.mail.allTo(EMAIL)).toHaveLength(1);
  const rows = await queue();
  expect(rows.map((row) => row.status).sort()).toEqual(['pending', 'sent']);
  const waiting = rows.find((row) => row.status === 'pending')!;
  expect(Math.round((+waiting.nextAttemptAt - Date.now()) / DAY)).toBe(30);
  expect(await run()).toBe(0);
});

it('keeps clients of one salon away from another', async () => {
  const south = await openSalon(ctx, await signUp(ctx, 'second@example.com'), 'South');
  await regular();
  await ctx.prisma.location.update({
    where: { id: south.locationId },
    data: { marketingRules: true },
  });
  await ctx.prisma.customer.create({
    data: {
      organizationId: south.orgId,
      name: 'Anna',
      phone: '+48600700999',
      email: EMAIL,
      consents: { create: { type: 'marketing', granted: true, version: 'v1' } },
    },
  });
  expect(await run()).toBe(1);
  const payload = { customerId: anna, productId: paste.id, locationId: south.locationId };
  expect(await mail(payload)).toBeNull();
});

it('the switch belongs to the signed-in client', async () => {
  const auth = await clientLogin(ctx, EMAIL);
  const path = '/v1/client/cosmetics';
  const read = async () => (await ctx.http().get(path).set(auth).expect(200)).body.reminders;
  expect(await read()).toBe(true);
  await ctx
    .http()
    .put(path + '/reminders')
    .send({ reminders: false })
    .expect(401);
  await ctx
    .http()
    .put(path + '/reminders')
    .set(salon.owner.auth)
    .send({ reminders: false })
    .expect(401);
  await ctx
    .http()
    .put(path + '/reminders')
    .set(auth)
    .send({ reminders: 'no' })
    .expect(400);
  expect(await read()).toBe(true);
  await ctx
    .http()
    .put(path + '/reminders')
    .set(auth)
    .send({ reminders: false })
    .expect(200);
  expect(await read()).toBe(false);
});

it('is written in every language', () => {
  for (const locale of Object.values(Locale)) {
    const input = {
      product: 'Paste',
      days: 28,
      price: '42',
      link: 'https://x',
      unsubscribeLink: 'u',
    };
    const { subject, text } = renderBuyAgain(locale, input);
    expect(subject).toContain('Paste');
    expect(text).toContain('42');
    expect(subject + text).not.toMatch(/[{}]/);
  }
});
