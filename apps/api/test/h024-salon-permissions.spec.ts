import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

// Give each specialist a single extra right so one grant cannot mask another.
// Check the expected rights against PermissionsService.catalog as well as the actual routes.
const roles = [
  { actor: 'owner', settings: true, sales: true, allVisits: true, contacts: true },
  { actor: 'manager', settings: true, sales: true, allVisits: true, contacts: true },
  { actor: 'pro', settings: true, sales: false, allVisits: false, contacts: false },
  { actor: 'visits', settings: false, sales: false, allVisits: true, contacts: false },
  { actor: 'contacts', settings: false, sales: false, allVisits: false, contacts: true },
  { actor: 'seller', settings: false, sales: true, allVisits: false, contacts: false },
  { actor: 'specialist', settings: false, sales: false, allVisits: false, contacts: false },
] as const;

const client = { name: 'Jan Nowak', phone: '+48600111222', email: 'jan@example.com' };
const discount = {
  name: 'Discount',
  kind: 'discount_percent',
  discountPercent: 10,
  cost: 2,
} as const;
const adjustment = { points: 10, reason: 'Opening balance' };
const tier = { name: 'Gold', threshold: 0, discountPercent: 5 };
const day = 86_400_000;

async function salon(owner: SignedInUser, name: string) {
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, name);
  const org = `/v1/organizations/${orgId}`;
  const base = `${org}/locations/${locationId}`;
  const { id: serviceId } = await ctx.prisma.service.create({
    data: { locationId, name: 'Cut', priceGrosze: 8000, durationMinutes: 30 },
  });
  const { id: customerId } = await ctx.prisma.customer.create({
    data: { organizationId: orgId, ...client },
  });
  const { id: programId } = await ctx.prisma.loyaltyProgram.create({
    data: { organizationId: orgId, enabled: true, mode: 'points', tiers: { create: tier } },
  });
  await ctx.prisma.staffAlertSettings.create({ data: { locationId, noShowRebookOffer: true } });
  const staff = (displayName: string, userId?: string) =>
    ctx.prisma.staffMember.create({ data: { locationId, displayName, userId } });
  const colleague = await staff('Ola');
  const visit = (
    staffId: string,
    daysAgo: number,
    status: 'completed' | 'no_show' = 'completed',
  ) => {
    const startAt = new Date(Date.now() - daysAgo * day);
    const endAt = new Date(startAt.getTime() + 30 * 60_000);
    return ctx.prisma.appointment.create({
      data: {
        locationId,
        serviceId,
        staffId,
        customerId,
        status,
        source: 'manual',
        startAt,
        endAt,
        blockedUntil: endAt,
        priceGrosze: 8000,
        durationMinutes: 30,
        bufferMinutes: 0,
      },
    });
  };
  const review = async (staffId: string, daysAgo: number, privateMessage = false) => {
    const { id: appointmentId } = await visit(staffId, daysAgo);
    return ctx.prisma.visitReview.create({
      data: { locationId, staffId, appointmentId, rating: 5, private: privateMessage },
    });
  };
  const waiting = (staffId: string) =>
    ctx.prisma.waitlistEntry.create({
      data: {
        locationId,
        serviceId,
        staffId,
        ...client,
        date: new Date(Date.now() + 3 * day),
        tokenHash: staffId,
      },
    });
  const order = () =>
    ctx.prisma.giftVoucherOrder.create({
      data: {
        locationId,
        number: 4821,
        buyerName: client.name,
        amountGrosze: 10000,
        gift: false,
        expiresAt: new Date(Date.now() + day),
      },
    });
  const voucher = (code = 'BONH2424') =>
    ctx.prisma.giftVoucher.create({
      data: { locationId, code, amountGrosze: 10000, balanceGrosze: 10000 },
    });
  return {
    orgId,
    locationId,
    org,
    base,
    programId,
    serviceId,
    customerId,
    staff,
    colleague,
    visit,
    review,
    waiting,
    order,
    voucher,
  };
}

describe.each(roles)('H024 $actor', ({ actor, settings, sales, allVisits, contacts }) => {
  const management = actor === 'owner' || actor === 'manager';
  let owner: SignedInUser;
  let user: SignedInUser;
  let salonData: Awaited<ReturnType<typeof salon>>;
  let ownId: string;
  let base: string;
  let loyalty: string;

  beforeAll(async () => {
    await resetState(ctx);
    owner = await signUp(ctx, 'owner@example.com');
    salonData = await salon(owner, 'Barber');
    base = salonData.base;
    loyalty = `${salonData.org}/loyalty`;
    user = owner;
    if (actor !== 'owner') {
      user = await signUp(ctx, 'member@example.com');
      const member = await ctx.prisma.membership.create({
        data: {
          userId: user.userId,
          organizationId: salonData.orgId,
          role: actor === 'manager' ? 'manager' : 'staff',
          locations: { create: [{ locationId: salonData.locationId }] },
        },
      });
      if (actor !== 'manager' && actor !== 'specialist') {
        const overrides = {
          pro: { manageSettings: true },
          seller: { sellVouchers: true },
          visits: { manageAllAppointments: true },
          contacts: { viewClientContacts: true },
        };
        await ctx
          .http()
          .put(`${salonData.org}/members/${member.id}/permissions`)
          .set(owner.auth)
          .send({
            version: member.version,
            staffCategoryId: null,
            access: actor === 'pro' ? 'specialist_pro' : 'specialist',
            overrides: overrides[actor],
          })
          .expect(200);
      }
    }
    ownId = (await salonData.staff('Kasia', user.userId)).id;
  });

  const get = (path: string) => ctx.http().get(path).set(user.auth);
  const post = (path: string, body: object = {}) => ctx.http().post(path).set(user.auth).send(body);
  const put = (path: string, body: object) => ctx.http().put(path).set(user.auth).send(body);
  const remove = (path: string) => ctx.http().delete(path).set(user.auth);
  const section = settings ? 200 : 403;
  const managers = management ? 200 : 403;
  const colleagueVisit = allVisits ? 200 : 403;

  it('has the expected effective permissions', async () => {
    const { body } = await get(`${salonData.org}/permissions`).expect(200);
    expect(body.me).toMatchObject({
      role: management ? actor : 'staff',
      permissions: {
        manageSettings: settings,
        sellVouchers: sales,
        viewClientContacts: contacts,
        viewAllAppointments: true,
        manageAllAppointments: allVisits,
      },
    });
  });

  it('checks the loyalty program, rules, tiers and referrals', async () => {
    for (const path of ['program', 'bonus-rules', 'tiers', 'referral']) {
      await get(`${loyalty}/${path}`).expect(section);
    }
    await put(`${loyalty}/program`, { version: 1, enabled: true, cashbackPercent: 8 }).expect(
      section,
    );
    await put(`${loyalty}/bonus-rules`, {
      rules: [{ name: 'Double', multiplier: 2, staffIds: [ownId] }],
    }).expect(section);
    await put(`${base}/loyalty/earn-rules`, {
      rules: [{ serviceId: salonData.serviceId, points: 3 }],
    }).expect(section);
    await put(`${loyalty}/tiers`, {
      basis: 'visits',
      periodDays: 90,
      tiers: [{ ...tier, discountPercent: 8 }],
    }).expect(section);
    await put(`${loyalty}/referral`, {
      version: 0,
      enabled: false,
      friendPercent: 10,
      rewardGrosze: 1000,
    }).expect(section);
  });

  it('checks reward management, client balances, redemptions and refunds', async () => {
    const account = `${loyalty}/accounts/${salonData.customerId}`;
    const rewards = `${loyalty}/rewards`;
    const reward = await ctx.prisma.loyaltyReward.create({
      data: { programId: salonData.programId, ...discount, cost: 200 },
    });
    await ctx.http().post(`${account}/adjustments`).set(owner.auth).send(adjustment).expect(201);
    const redeem = { rewardId: reward.id };
    const coupon = await ctx
      .http()
      .post(`${account}/redemptions`)
      .set(owner.auth)
      .send(redeem)
      .expect(201);

    await get(account).expect(section);
    await get(`${loyalty}/transactions`).expect(section);
    await get(rewards).expect(section);
    await post(rewards, discount).expect(settings ? 201 : 403);
    await put(`${rewards}/${reward.id}`, { ...discount, version: 1, name: 'Updated' }).expect(
      section,
    );
    await post(`${account}/adjustments`, adjustment).expect(settings ? 201 : 403);
    await post(`${account}/redemptions`, redeem).expect(settings ? 201 : 403);
    await post(`${loyalty}/coupons/${coupon.body.id}/cancel`, { version: 1 }).expect(section);
    await remove(`${rewards}/${reward.id}`).expect(settings ? 204 : 403);
    const after = await ctx.http().get(account).set(owner.auth).expect(200);
    expect(after.body.balance).toBe(settings ? 18 : 8);
  });

  it('checks listing, creating, editing and stopping promo codes', async () => {
    const path = `${base}/promo-codes`;
    const promo = await ctx.prisma.promoCode.create({
      data: { locationId: salonData.locationId, code: 'WINTER', percent: 5, serviceIds: [] },
    });
    const terms = {
      percent: 10,
      amountGrosze: null,
      validUntil: null,
      serviceIds: [salonData.serviceId],
    };
    await get(path).expect(section);
    await post(path, { ...terms, code: 'SUMMER' }).expect(settings ? 201 : 403);
    await put(`${path}/${promo.id}`, { ...terms, code: promo.code, version: 1 }).expect(section);
    await put(`${path}/${promo.id}/stop`, { version: settings ? 2 : 1 }).expect(section);
    const saved = await ctx.prisma.promoCode.findUniqueOrThrow({ where: { id: promo.id } });
    expect(saved.percent).toBe(settings ? 10 : 5);
    expect(saved.stoppedAt !== null).toBe(settings);
  });

  it('separates voucher settings, sales and collection of orders', async () => {
    const order = await salonData.order();
    await get(`${base}/gift-voucher-settings`).expect(managers);
    await put(`${base}/gift-voucher-settings`, {
      enabled: true,
      presetsGrosze: [10000],
      minGrosze: 5000,
      maxGrosze: 20000,
    }).expect(actor === 'owner' ? 200 : 403);
    await post(`${base}/gift-vouchers`, { amountGrosze: 5000 }).expect(sales ? 201 : 403);
    const orders = await get(`${base}/gift-voucher-orders`).expect(sales ? 200 : 403);
    if (sales) expect(orders.body.orders).toMatchObject([{ id: order.id }]);
    await post(`${base}/gift-voucher-orders/${order.id}/pay`, { paymentMethod: 'cash' }).expect(
      sales ? 200 : 403,
    );
    const saved = await ctx.prisma.giftVoucherOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.status).toBe(sales ? 'paid' : 'waiting');
    expect(saved.voucherId !== null).toBe(sales);
  });

  it('allows voucher lookup and spending, reserves exports, edits, undo and cancellation for management', async () => {
    const cards = `${base}/gift-vouchers`;
    const card = await salonData.voucher();
    const path = `${cards}/${card.id}`;
    await get(cards).expect(managers);
    await get(`${cards}/export.csv`).expect(managers);
    await get(`${cards}/uses.csv`).expect(managers);
    await get(`${cards}/code/${card.code}`).expect(200);
    await get(path).expect(200);
    await ctx.http().patch(path).set(user.auth).send({ note: 'Birthday' }).expect(managers);
    const spent = await post(`${path}/redeem`, { amountGrosze: 1000 }).expect(200);
    await post(`${path}/uses/${spent.body.uses[0].id}/undo`).expect(managers);
    await post(`${path}/cancel`).expect(managers);
    const saved = await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: card.id } });
    expect(saved.cancelledAt !== null).toBe(management);
    expect(saved.note).toBe(management ? 'Birthday' : null);
    if (!management) expect(saved.balanceGrosze).toBe(9000);
  });

  it('checks visit access for voucher balances and payments', async () => {
    const card = await salonData.voucher('VISIT024');
    for (const staffId of [ownId, salonData.colleague.id]) {
      const expected = staffId === ownId ? 200 : colleagueVisit;
      const visit = await salonData.visit(staffId, 5);
      const path = `${base}/appointments/${visit.id}`;
      await get(`${path}/gift-voucher-balance/${card.code}`).expect(expected);
      await post(`${base}/gift-vouchers/${card.id}/redeem`, {
        amountGrosze: 1000,
        appointmentId: visit.id,
      }).expect(expected);
      await get(`${path}/gift-voucher-payments`).expect(expected);
    }
    const saved = await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: card.id } });
    expect(saved.balanceGrosze).toBe(allVisits ? 8000 : 9000);
  });

  it('checks loyalty coupon and tier changes on own and colleagues’ visits', async () => {
    const account = await ctx.prisma.loyaltyAccount.upsert({
      where: {
        programId_customerId_currency: {
          programId: salonData.programId,
          customerId: salonData.customerId,
          currency: 'PLN',
        },
      },
      create: { programId: salonData.programId, customerId: salonData.customerId },
      update: {},
    });
    for (const staffId of [ownId, salonData.colleague.id]) {
      const expected = staffId === ownId ? 200 : colleagueVisit;
      const visit = await salonData.visit(staffId, 6);
      const path = `${base}/appointments/${visit.id}`;
      const coupon = await ctx.prisma.loyaltyCoupon.create({
        data: {
          accountId: account.id,
          ...discount,
          cost: 0, // A gift coupon, with no points debited.
          code: staffId === ownId ? 'OWN024' : 'OTHER024',
        },
      });
      await get(`${path}/coupons`).expect(expected);
      // A refused change must leave a valid removal case. Have the owner apply it first.
      const apply = async (url: string, data: object) => {
        await post(url, data).expect(expected);
        if (expected === 403) await ctx.http().post(url).set(owner.auth).send(data).expect(200);
      };
      await apply(`${path}/coupons`, { version: 1, couponId: coupon.id });
      await post(`${path}/coupons/${coupon.id}/remove`, { version: 2 }).expect(expected);
      const saved = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
      expect(saved.version).toBe(expected === 200 ? 3 : 2);

      const tierVisit = await salonData.visit(staffId, 7);
      const tierPath = `${base}/appointments/${tierVisit.id}/tier-discount`;
      await apply(tierPath, { version: 1 });
      await post(`${tierPath}/remove`, { version: 2 }).expect(expected);
      const after = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: tierVisit.id } });
      expect(after.tierDiscountGrosze > 0).toBe(expected === 403);
    }
  });

  it('limits public reviews by visit access and private messages, replies and export by role', async () => {
    const own = await salonData.review(ownId, 1);
    const other = await salonData.review(salonData.colleague.id, 2);
    const privateReview = await salonData.review(ownId, 3, true);
    await get(`${base}/review-settings`).expect(section);
    await put(`${base}/review-settings`, { version: 0, enabled: true, requestHours: 3 }).expect(
      section,
    );
    const { body } = await get(`${base}/reviews`).expect(200);
    const expected = [own.id];
    if (allVisits) expected.push(other.id);
    if (management) expected.push(privateReview.id);
    expect(body.items.map((row: { id: string }) => row.id).sort()).toEqual(expected.sort());
    expect(body.count).toBe(expected.length);
    await get(`${base}/reviews/export.csv`).expect(managers);
    const path = `${base}/reviews/${own.id}/reply`;
    await put(path, { text: 'Thank you' }).expect(managers);
    if (!management)
      await ctx.http().put(path).set(owner.auth).send({ text: 'Owner reply' }).expect(200);
    await remove(path).expect(managers);
    const saved = await ctx.prisma.visitReview.findUniqueOrThrow({ where: { id: own.id } });
    expect(saved.reply).toBe(management ? null : 'Owner reply');
  });

  it('checks message previews, reminders and staff alerts', async () => {
    const location = await get(base).expect(200);
    await post(`${base}/notification-preview`, { kind: 'waitlist' }).expect(section);
    await ctx
      .http()
      .patch(base)
      .set(user.auth)
      .send({ version: location.body.version, reminderDaysBefore: 2 })
      .expect(section);
    await get(`${base}/staff-alert-settings`).expect(section);
    await put(`${base}/staff-alert-settings`, { version: 1, morningSummary: false }).expect(
      section,
    );
  });

  it('only queues rebooking messages for visits the member manages', async () => {
    for (const staffId of [ownId, salonData.colleague.id]) {
      const expected = staffId === ownId ? 200 : colleagueVisit;
      const visit = await salonData.visit(staffId, 4, 'no_show');
      const path = `${base}/appointments/${visit.id}/rebook-offer`;
      await get(path).expect(expected);
      await post(path).expect(expected);
    }
    expect(
      await ctx.prisma.notificationOutbox.count({ where: { type: 'client_no_show_rebook' } }),
    ).toBe(allVisits ? 2 : 1);
  });

  it('lists, counts and marks only personal notifications', async () => {
    const other = await signUp(ctx, 'other@example.com');
    await ctx.prisma.membership.create({
      data: {
        organizationId: salonData.orgId,
        role: 'staff',
        userId: other.userId,
        locations: { create: [{ locationId: salonData.locationId }] },
      },
    });
    const notification = (userId: string) =>
      ctx.prisma.notification.create({
        data: {
          userId,
          organizationId: salonData.orgId,
          type: 'appointment.created',
          data: { locationId: salonData.locationId },
        },
      });
    const mine = await notification(user.userId);
    const theirs = await notification(other.userId);
    const path = '/v1/me/notifications';
    const query = `?locationId=${salonData.locationId}`;
    const feed = await get(path + query).expect(200);
    expect(feed.body).toMatchObject([{ id: mine.id, read: false }]);
    await get(`${path}/unread-count${query}`).expect(200, { unread: 1 });
    await get(`${path}/open-visits${query}`).expect(200);
    await post(`${path}/read${query}`, { ids: [mine.id, theirs.id] }).expect(200, { updated: 1 });
    await get(`${path}/unread-count${query}`).expect(200, { unread: 0 });
    expect(await ctx.prisma.notification.findUnique({ where: { id: theirs.id } })).toEqual(theirs);
  });

  it('limits the personal waitlist to the signed-in profile and hides contacts without permission', async () => {
    const mine = await salonData.waiting(ownId);
    const other = await salonData.waiting(salonData.colleague.id);
    const list = await get(`${base}/waitlist`).expect(managers);
    if (management) expect(list.body.items).toHaveLength(2);
    const personal = await get(`${base}/waitlist/mine`).expect(200);
    expect(personal.body.items).toMatchObject([
      {
        id: mine.id,
        phone: contacts ? client.phone : null,
        email: contacts ? client.email : null,
      },
    ]);
    await post(`${base}/waitlist/${other.id}/remove`).expect(managers);
    const saved = await ctx.prisma.waitlistEntry.findUniqueOrThrow({ where: { id: other.id } });
    expect(saved.status).toBe(management ? 'cancelled' : 'waiting');
  });
});

it('H024 rejects another salon and its records even for an owner, without changing either salon', async () => {
  await resetState(ctx);
  const owner = await signUp(ctx, 'owner@example.com');
  const here = await salon(owner, 'Barber');
  const there = await salon(await signUp(ctx, 'other@example.com'), 'Hair');
  const { locationId, customerId } = there;
  const order = await there.order();
  const voucher = await here.voucher();
  const visit = await there.visit(there.colleague.id, 1, 'no_show');
  const completed = await there.visit(there.colleague.id, 3);
  const review = await there.review(there.colleague.id, 2);
  const entry = await there.waiting(there.colleague.id);
  const promo = await ctx.prisma.promoCode.create({
    data: { locationId, code: 'WINTER', percent: 5, serviceIds: [] },
  });
  await ctx.prisma.notification.create({
    data: {
      userId: owner.userId,
      organizationId: there.orgId,
      type: 'appointment.created',
      data: { locationId },
    },
  });
  const snapshot = async () => ({
    accounts: await ctx.prisma.loyaltyAccount.findMany(),
    promos: await ctx.prisma.promoCode.findMany(),
    orders: await ctx.prisma.giftVoucherOrder.findMany(),
    vouchers: await ctx.prisma.giftVoucher.findMany(),
    payments: await ctx.prisma.giftVoucherUse.findMany(),
    reviews: await ctx.prisma.visitReview.findMany(),
    reminders: await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } }),
    messages: await ctx.prisma.notificationOutbox.findMany({ orderBy: { id: 'asc' } }),
    notifications: await ctx.prisma.notification.findMany(),
    waitlist: await ctx.prisma.waitlistEntry.findMany(),
  });
  const before = await snapshot();
  const { auth } = owner;
  const { base } = here;
  await ctx.http().get(`${there.org}/loyalty/program`).set(auth).expect(404);
  await ctx
    .http()
    .post(`${here.org}/loyalty/accounts/${customerId}/adjustments`)
    .set(auth)
    .send(adjustment)
    .expect(404);
  await ctx
    .http()
    .put(`${base}/promo-codes/${promo.id}/stop`)
    .set(auth)
    .send({ version: 1 })
    .expect(404);
  await ctx
    .http()
    .post(`${base}/gift-voucher-orders/${order.id}/pay`)
    .set(auth)
    .send({ paymentMethod: 'cash' })
    .expect(404);
  await ctx
    .http()
    .post(`${base}/gift-vouchers/${voucher.id}/redeem`)
    .set(auth)
    .send({ amountGrosze: 1000, appointmentId: completed.id })
    .expect(404);
  await ctx
    .http()
    .put(`${base}/reviews/${review.id}/reply`)
    .set(auth)
    .send({ text: 'Thank you' })
    .expect(404);
  await ctx
    .http()
    .patch(`${here.org}/locations/${locationId}`)
    .set(auth)
    .send({ version: before.reminders.version, reminderDaysBefore: 2 })
    .expect(404);
  await ctx.http().post(`${base}/appointments/${visit.id}/rebook-offer`).set(auth).expect(404);
  await ctx
    .http()
    .post('/v1/me/notifications/read')
    .set(auth)
    .send({ locationId, all: true })
    .expect(404);
  await ctx.http().post(`${base}/waitlist/${entry.id}/remove`).set(auth).expect(404);
  expect(await snapshot()).toEqual(before);
});
