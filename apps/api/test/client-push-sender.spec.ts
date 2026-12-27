import { afterEach, expect, it, vi } from 'vitest';
import { ExpoClientPushSender, RECEIPT_CHUNK } from '../src/client-push/client-push.sender';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('E002: skips an unavailable receipt without losing the rest of the response', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({
        data: {
          pending: null,
          delivered: { status: 'ok' },
          gone: { status: 'error', details: { error: 'DeviceNotRegistered' } },
        },
      }),
    ),
  );
  const receipts = await new ExpoClientPushSender().receipts(['pending', 'delivered', 'gone']);
  expect(receipts.has('pending')).toBe(false);
  expect(receipts.get('delivered')).toEqual({ ok: true });
  expect(receipts.get('gone')).toMatchObject({ ok: false, deviceGone: true });
});

it('E002: a failed receipt request does not block the next batch or retry immediately', async () => {
  const post = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ data: { last: { status: 'ok' } } }));
  vi.stubGlobal('fetch', post);
  const ids = Array.from({ length: RECEIPT_CHUNK }, (_, i) => String(i));
  const result = await new ExpoClientPushSender().receipts([...ids, 'last']);
  expect(post).toHaveBeenCalledTimes(2);
  expect([...result]).toEqual([['last', { ok: true }]]);
});

it('E002: a refused message does not shift or resend the accepted message', async () => {
  const post = vi.fn().mockResolvedValue(
    Response.json({
      data: [
        { status: 'error', details: { error: 'MessageTooBig' } },
        { status: 'ok', id: 'accepted' },
      ],
    }),
  );
  vi.stubGlobal('fetch', post);
  const messages = ['first', 'second'].map((to) => ({
    to,
    title: 'Visit',
    body: 'Reminder',
    data: { type: 'client_reminder' },
  }));
  expect(await new ExpoClientPushSender().send(messages)).toEqual([
    { ok: false, deviceGone: false, error: 'MessageTooBig' },
    { ok: true, id: 'accepted' },
  ]);
  expect(post).toHaveBeenCalledTimes(1);
});
