import { expect, it, vi } from 'vitest';
import { MemoryMailService } from '../src/mail/mail.service';
import { expiresAt } from '../src/shop/order-deadline';
import { queueOrderMail, queueReminder, ShippingMail } from '../src/shop/shipping-mail';
import { visitPickupNotice } from '../src/shop/visit-pickup-notice';
import type { ShopOrderMail } from '../src/generated/prisma/client';

const salon = {
  organizationId: 'company',
  name: 'Studio',
  email: 'shop@example.org',
  timezone: 'Europe/Warsaw',
  defaultLocale: 'pl',
  shopReservationDays: 2,
} as const;
const order = {
  id: 'a0123456-0000-4000-8000-000000000001',
  email: 'buyer@example.org',
  locale: 'en',
  pickupAt: new Date(),
  status: 'new',
  carrier: null,
  trackingNumber: null,
} as const;
const deadline = new Date(expiresAt(order.pickupAt, salon));
const link = 'https://example.org/private-order';

function mailbox(current: object) {
  let row: ShopOrderMail;
  const shopOrderMail = {
    create: ({ data }: { data: ShopOrderMail }) => {
      row = { ...data, id: 'letter' };
    },
    findUniqueOrThrow: () => row,
    update: ({ data }: { data: Partial<ShopOrderMail> }) => {
      Object.assign(row, data);
    },
    delete: vi.fn(),
  };
  const claim = vi.fn().mockResolvedValue([]);
  const db = {
    shopOrderMail,
    $queryRaw: claim,
    shopOrder: { findUnique: () => ({ ...current, location: salon }) },
  } as never;
  const mail = new MemoryMailService();
  const notify = vi.fn().mockResolvedValue(1);
  const worker = new ShippingMail(db, mail, {} as never, { notify } as never);
  const flush = () => {
    claim.mockResolvedValueOnce([{ id: row.id }]);
    return worker.flush();
  };
  return { db, mail, notify, flush, removed: shopOrderMail.delete };
}

it('a mail retry does not repeat the pickup push', async () => {
  const box = mailbox(order);
  await queueReminder(box.db, order, salon, deadline, link);
  box.mail.failNext(1);
  await box.flush();
  expect(box.mail.sent).toHaveLength(0);
  expect(box.removed).not.toHaveBeenCalled();
  await box.flush();
  expect(box.notify).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      type: 'order_pickup_reminder',
      email: order.email,
    }),
  );
  expect(box.mail.sent).toMatchObject([
    { to: order.email, subject: 'Pick up your order by', text: expect.stringContaining(link) },
  ]);
});

it.each([{ status: 'delivered' }, { status: 'cancelled' }, { pickupAt: deadline }, { email: '' }])(
  'drops a stale pickup notice after %o',
  async (edit) => {
    const box = mailbox({ ...order, ...edit });
    await queueReminder(box.db, order, salon, deadline, link);
    await box.flush();
    expect(box.notify).not.toHaveBeenCalled();
    expect(box.mail.sent).toHaveLength(0);
    expect(box.removed).toHaveBeenCalledOnce();
  },
);

it('a cancellation goes to the buyer by both channels, without a private link in the push', async () => {
  const cancelled = { ...order, status: 'cancelled' } as const;
  const box = mailbox(cancelled);
  await queueOrderMail(box.db, cancelled, salon, link);
  await box.flush();
  expect(box.mail.sent).toMatchObject([{ to: order.email, subject: 'Order cancelled' }]);
  const [notice] = box.notify.mock.calls[0]!;
  expect(notice).toMatchObject({ type: 'order_cancelled', email: order.email });
  expect(notice.text('pl')).toEqual({ title: 'Zamówienie anulowane', body: 'Studio · #A0123456' });
});

it.each(['new', 'accepted', 'shipped', 'cancelled'])(
  'only reminds the seller of an outstanding courier order (%s)',
  async (status) => {
    const courier = { ...order, pickupAt: null, createdAt: new Date() };
    const box = mailbox({ ...courier, status });
    await queueReminder(box.db, courier, salon, deadline, link);
    await box.flush();
    expect(box.notify).not.toHaveBeenCalled();
    expect(box.mail.sent).toHaveLength(status === 'new' ? 1 : 0);
    if (status === 'new') {
      expect(box.mail.sent[0]).toMatchObject({
        to: salon.email,
        subject: 'Zamówienie kurierskie czeka na przyjęcie',
      });
      expect(box.mail.sent[0]!.text).not.toContain(link);
      expect(box.mail.sent[0]!.text).not.toContain(order.email);
    }
  },
);

it('rechecks the visit pickup and skips an erased client or a product already handed over', async () => {
  const customer = {
    email: order.email,
    organizationId: salon.organizationId,
    anonymizedAt: null as Date | null,
  };
  const row = {
    status: 'reserved',
    createdAt: order.pickupAt,
    location: salon,
    name: 'Wax',
    quantity: 1,
    appointment: { status: 'completed', locale: 'en', customer },
    afterVisitPickup: true,
  };
  const db = { productReservation: { findUnique: () => row } } as never;
  const payload = { reservationId: 'pickup', deadline: deadline.getTime() };
  expect(await visitPickupNotice(db, payload)).toMatchObject({
    push: { type: 'order_pickup_reminder' },
    mail: { to: order.email },
  });
  row.status = 'handed';
  expect(await visitPickupNotice(db, payload)).toBeNull();
  row.status = 'expired';
  const cancelled = { ...payload, deadline: null };
  expect(await visitPickupNotice(db, cancelled)).toMatchObject({
    push: { type: 'order_cancelled' },
  });
  customer.anonymizedAt = new Date();
  expect(await visitPickupNotice(db, cancelled)).toBeNull();
});
