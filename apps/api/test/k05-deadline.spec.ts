import { afterEach, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { MemoryMailService, SEND_TIMEOUT_MS } from '../src/mail/mail.service';
import { MemorySmsService } from '../src/sms/sms.service';
import { ShippingMail } from '../src/shop/shipping-mail';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('stops waiting for an unanswered queue alert', async () => {
  const mail = new MemoryMailService();
  const worker = new OutboxService(
    { $queryRaw: async () => [{ failed: 1 }] } as never,
    mail,
    { PLATFORM_ADMIN_EMAILS: ['admin@example.com'] } as never,
    {} as never,
  );
  vi.spyOn(mail, 'send').mockReturnValue(new Promise<void>(() => {}));
  vi.useFakeTimers();
  const done = vi.fn();
  const cycle = worker.checkAlerts().then(done);
  await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS);
  expect(done).toHaveBeenCalledWith(true);
  await cycle;
});

it('moves past a silent shop mailbox and releases the worker', async () => {
  const mail = new MemoryMailService();
  const first = {
    id: '019ff000-0000-7000-8000-000000000001',
    recipient: 'slow@example.com',
    subject: 'Order',
    text: 'Order',
  };
  const second = {
    ...first,
    id: '019ff000-0000-7000-8000-000000000002',
    recipient: 'other@example.com',
  };
  const claim = vi
    .fn()
    .mockResolvedValueOnce([first])
    .mockResolvedValueOnce([second])
    .mockResolvedValue([]);
  const shopOrderMail = {
    findUniqueOrThrow: vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second),
    delete: vi.fn(),
    updateMany: vi.fn(),
  };
  const worker = new ShippingMail({ $queryRaw: claim, shopOrderMail } as never, mail, {} as never);
  vi.spyOn(mail, 'send').mockReturnValueOnce(new Promise<void>(() => {}));
  vi.useFakeTimers();
  vi.setSystemTime(Number.parseInt('019ff0000000', 16));
  const cycle = worker.flush();
  await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS);
  expect(shopOrderMail.updateMany).not.toHaveBeenCalled();
  expect(mail.allTo(second.recipient)).toHaveLength(1);
  expect(shopOrderMail.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: second.id } });
  await cycle;
  await worker.flush();
  expect(claim).toHaveBeenCalledTimes(4);
});

it('maps a silent booking SMS gateway to a temporary delivery error', async () => {
  const sms = new MemorySmsService();
  vi.spyOn(sms, 'send').mockReturnValueOnce(new Promise<void>(() => {}));
  vi.useFakeTimers();
  const result = sms.sendBookingCode('+48600100200', 'Booking code').catch((error) => error);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await result).toMatchObject({ status: 503, code: 'SMS_UNAVAILABLE' });
});

it('stops automatic retries for an hour-old letter even after a worker restart', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Number.parseInt('019ff0000000', 16) + 3600000);
  const row = {
    id: '019ff000-0000-7000-8000-000000000001',
    nextAttemptAt: new Date(Date.now() + 300000),
  };
  const mail = new MemoryMailService();
  mail.failNext(1);
  const shopOrderMail = { findUniqueOrThrow: async () => row, updateMany: vi.fn() };
  const worker = new ShippingMail(
    {
      $queryRaw: vi.fn().mockResolvedValueOnce([row]).mockResolvedValue([]),
      shopOrderMail,
    } as never,
    mail,
    {} as never,
  );
  await worker.flush();
  expect(shopOrderMail.updateMany).toHaveBeenCalledWith({
    where: row,
    data: { nextAttemptAt: new Date('9999-12-31T00:00:00Z') },
  });
});

it('limits code email delivery to three seconds and allows the next send', async () => {
  vi.useFakeTimers();
  const mail = new MemoryMailService();
  const message = { to: 'client@example.com', subject: 'Code', text: 'Code' };
  vi.spyOn(mail, 'send').mockReturnValueOnce(new Promise<void>(() => {}));
  const result = mail.sendCode(message).catch((error) => error);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await result).toMatchObject({ status: 503, code: 'EMAIL_UNAVAILABLE' });
  await mail.sendCode(message);
  expect(mail.sent).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});
