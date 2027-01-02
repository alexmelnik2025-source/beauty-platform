import { expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { MemoryMailService, SEND_TIMEOUT_MS, SmtpMailService } from '../src/mail/mail.service';

it('applies the time limits to the SMTP connection and preserves its URL settings', () => {
  const smtp = new SmtpMailService('smtp://127.0.0.1:1025?requireTLS=true', 'test@example.com');
  expect(smtp['transporter'].transporter).toMatchObject({
    options: {
      host: '127.0.0.1',
      port: 1025,
      requireTLS: true,
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: SEND_TIMEOUT_MS,
    },
  });
});

// Feed the worker one claimed row at a time. The integration suite covers SQL
// ordering and concurrent claims. These tests exercise delivery without a database.
function delivery(addresses: string[]) {
  const mail = new MemoryMailService();
  const claim = vi.fn().mockResolvedValue([]);
  const update = vi.fn();
  const worker = new OutboxService(
    { $queryRaw: claim, notificationOutbox: { update } } as never,
    mail,
    {} as never,
    {} as never,
    {} as never,
  );
  worker['render'] = async () => addresses.map((to) => ({ to, subject: 'Visit', text: 'Visit' }));
  const attempt = (attempts: number, payload: unknown = { appointmentId: 'visit', version: 1 }) => {
    claim.mockResolvedValueOnce([{ id: 'notice', type: 'salon_new_booking', attempts, payload }]);
    return worker.drain();
  };
  return { mail, update, attempt };
}

it('persists successful recipients and retries only a rejected copy after the list changes', async () => {
  const addresses = ['first@example.com', 'busy@example.com', 'last@example.com'];
  const { mail, update, attempt } = delivery(addresses);
  const send = mail.send.bind(mail);
  const spy = vi.spyOn(mail, 'send').mockImplementation(async (message, options) => {
    if (message.to === 'busy@example.com') throw new Error('Rejected');
    await send(message, options);
  });
  await attempt(1);
  expect(mail.sent.map((m) => m.to)).toEqual(['first@example.com', 'last@example.com']);
  const retry = update.mock.calls[0]![0].data;
  expect(retry).toMatchObject({ status: 'pending', lockedUntil: null });
  expect(JSON.stringify(retry.payload)).not.toContain('@');
  const key = spy.mock.calls[1]![1]?.idempotencyKey;
  expect(key).toEqual(expect.any(String));
  addresses.shift();
  spy.mockClear().mockImplementation(send);
  await attempt(2, retry.payload);
  expect(spy).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: 'busy@example.com' }), {
    idempotencyKey: key,
  });
  expect(update.mock.calls[1]![0].data.status).toBe('sent');
});

it('reuses the key when the provider accepted a copy but never acknowledged it', async () => {
  const { mail, update, attempt } = delivery(['slow@example.com']);
  const send = mail.send.bind(mail);
  const spy = vi.spyOn(mail, 'send').mockImplementationOnce(async (message, options) => {
    await send(message, options);
    return new Promise<void>(() => {});
  });
  vi.useFakeTimers();
  try {
    const cycle = attempt(1);
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS);
    expect(update).toHaveBeenCalledOnce();
    await cycle;
    const retry = update.mock.calls[0]![0].data;
    expect(retry).toMatchObject({ status: 'pending', lockedUntil: null });
    await attempt(2, retry.payload);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1]![1]).toEqual(spy.mock.calls[0]![1]);
    expect(mail.sent).toHaveLength(1);
    expect(update.mock.calls[1]![0].data.status).toBe('sent');
  } finally {
    vi.useRealTimers();
  }
});

it('does not resubmit a slow SMTP delivery before or after its late acknowledgement', async () => {
  const smtp = new SmtpMailService('smtp://127.0.0.1:1025', 'test@example.com');
  const message = { to: 'client@example.com', subject: 'Visit', text: 'Visit' };
  const options = { idempotencyKey: 'visit-1' };
  let acknowledge!: () => void;
  const reply = new Promise<void>((resolve) => {
    acknowledge = resolve;
  });
  const send = vi.spyOn(smtp['transporter'], 'sendMail').mockReturnValue(reply);
  vi.useFakeTimers();
  try {
    const first = smtp.send(message, options);
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS + 30_000);
    const retry = smtp.send(message, options);
    acknowledge();
    await Promise.all([first, retry]);
    await smtp.send(message, options);
    expect(send).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it('allows a new SMTP attempt after an explicit refusal', async () => {
  const smtp = new SmtpMailService('smtp://127.0.0.1:1025', 'test@example.com');
  const message = { to: 'client@example.com', subject: 'Visit', text: 'Visit' };
  const options = { idempotencyKey: 'visit-1' };
  const send = vi
    .spyOn(smtp['transporter'], 'sendMail')
    .mockRejectedValueOnce(new Error('Mailbox busy'))
    .mockResolvedValueOnce(undefined);
  await expect(smtp.send(message, options)).rejects.toThrow('Mailbox busy');
  await smtp.send(message, options);
  expect(send).toHaveBeenCalledTimes(2);
});

it('releases a stalled SMTP request so later attempts can recover', async () => {
  const smtp = new SmtpMailService('smtp://127.0.0.1:1025', 'test@example.com');
  const message = { to: 'client@example.com', subject: 'Visit', text: 'Visit' };
  const options = { idempotencyKey: 'visit-1' };
  const send = vi
    .spyOn(smtp['transporter'], 'sendMail')
    .mockReturnValueOnce(new Promise<void>(() => {}))
    .mockResolvedValueOnce(undefined);
  vi.useFakeTimers();
  try {
    void smtp.send(message, options);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await smtp.send(message, options);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
