import { expect, it, jest } from '@jest/globals';
import { BusinessApi, type Location, type SalonReviews } from '../src/api';
import { unconfirmedWrite, writeErrorText } from '../src/guard';
import { DICTIONARIES } from '../src/i18n';
import { messagesChanges, messagesForm, submittedFieldsMatch } from '../src/messages';
import { BusinessNetwork, OfflineError, screenRead } from '../src/network';
import { readInboxPage, preserveReadReceipts } from '../src/notifications';
import { appendReviews, confirmedReply, reviewSettingsChanged } from '../src/reviews';
import { withNetworkTimeout } from '../src/screens/HistoryScreen';
import { MessagePreviewRequests } from '../src/screens/MessagesScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

const salon = { orgId: 'org', locationId: 'loc' };
const lost = new TypeError('Connection reset');
async function session() {
  const send = jest.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  const network = new BusinessNetwork();
  const api = new BusinessApi(
    'https://api.test',
    { get: async () => null, set: async () => {} },
    send,
    undefined,
    network,
  );
  send.mockResolvedValueOnce(Response.json({ accessToken: 'access', refreshToken: 'refresh' }));
  await api.verifyCode({ email: 'owner@example.com' }, '123456', 'pl');
  send.mockClear();
  return { api, send, network };
}

it.each(['Thanks', null])(
  'reconciles a lost reply write (%s) against the older page',
  async (value) => {
    const { api, send } = await session();
    send.mockRejectedValueOnce(lost);
    const write =
      value === null
        ? api.removeReviewReply('org', 'loc', 'r')
        : api.replyToReview('org', 'loc', 'r', value);
    await expect(write).rejects.toBeInstanceOf(OfflineError);
    const offline = new OfflineError();
    expect(unconfirmedWrite(offline)).toBe(true);
    expect(writeErrorText(offline, DICTIONARIES.pl)).toBeTruthy();
    send
      .mockResolvedValueOnce(Response.json({ items: [], nextBefore: 'next' }))
      .mockResolvedValueOnce(Response.json({ items: [{ id: 'r', reply: value }] }));
    const result = await confirmedReply(
      (before) => api.reviews('org', 'loc', { before }),
      'r',
      value,
    );
    expect(result).toEqual({ id: 'r', reply: value });
    expect(send.mock.calls.map(([, init]) => init?.method)).toEqual([
      value === null ? 'DELETE' : 'PUT',
      'GET',
      'GET',
    ]);
  },
);

it('keeps the previous settings distinct from an unconfirmed change until reread', async () => {
  const { api, send } = await session();
  const saved = { enabled: true, requestHours: 24, version: 1 };
  const form = { ...saved, enabled: false };
  send.mockRejectedValueOnce(lost).mockResolvedValueOnce(Response.json({ ...form, version: 2 }));
  await expect(api.saveReviewSettings('org', 'loc', form)).rejects.toBeInstanceOf(OfflineError);
  expect(reviewSettingsChanged(saved, form)).toBe(true);
  expect(reviewSettingsChanged(await api.reviewSettings('org', 'loc'), form)).toBe(false);
});

it.each(['settings', 'csv'] as const)(
  'rejects stalled %s instead of returning a successful result',
  async (kind) => {
    const { api, send } = await session();
    jest.useFakeTimers();
    try {
      send.mockImplementationOnce(() => new Promise<never>(() => {}));
      const read =
        kind === 'csv' ? api.reviewsCsv('org', 'loc', 'pl') : api.reviewSettings('org', 'loc');
      const failed = expect(withNetworkTimeout<unknown>(read)).rejects.toThrow('Request timed out');
      await jest.advanceTimersByTimeAsync(30000);
      await failed;
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  },
);

it('keeps the displayed review on a failed page and ignores an overlapping row on retry', async () => {
  const { api, send, network } = await session();
  const shown = [{ id: 'a', reply: 'Thanks' }] as SalonReviews['items'];
  send
    .mockRejectedValueOnce(lost)
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'a', reply: null }, { id: 'b' }] }));
  const load = () => api.reviews('org', 'loc', { before: 'a' }, controller.signal);
  let retried!: Promise<SalonReviews>;
  const controller = screenRead(() => {
    retried = load();
  });
  await expect(load()).rejects.toBeInstanceOf(OfflineError);
  network.snapshot()?.retry?.();
  await Promise.resolve();
  const page = await retried;
  expect(appendReviews(shown, page.items)).toEqual([shown[0], { id: 'b' }]);
  expect(send.mock.calls[1]?.[0]).toBe(send.mock.calls[0]?.[0]);
});

it('drops the pending preview when typing and allows the new preview immediately', async () => {
  const { api, send } = await session();
  const requests = new MessagePreviewRequests();
  let resolve!: (response: Response) => void;
  send
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValueOnce(Response.json({ text: 'New' }));
  const old = withNetworkTimeout(
    api.notificationPreview('org', 'loc', 'rebook', 'Old'),
    requests.start(),
  );
  expect(requests.start()).toBeUndefined();
  requests.cancel();
  await expect(old).rejects.toThrow();
  const current = requests.start()!;
  await expect(
    withNetworkTimeout(api.notificationPreview('org', 'loc', 'rebook', 'New'), current),
  ).resolves.toMatchObject({ text: 'New' });
  resolve(Response.json({ text: 'Old' }));
  expect(current.aborted).toBe(false);
});

it('keeps a custom message eligible for retry until the saved text matches', async () => {
  const { api, send } = await session();
  const saved = {
    rebookReminderDays: 30,
    rebookReminderText: 'Old',
    reminderHoursBefore: 24,
    waitlistHoldMinutes: 0,
  } as Location;
  const draft = { ...messagesForm(saved), rebookText: 'New' };
  const patch = { rebookReminderText: 'New' };
  send.mockRejectedValueOnce(lost);
  await expect(api.updateLocation('org', 'loc', 1, patch)).rejects.toBeInstanceOf(OfflineError);
  expect(messagesChanges(saved, draft)).toEqual({ changes: patch });
  expect(submittedFieldsMatch(saved, patch)).toBe(false);
  expect(submittedFieldsMatch({ ...saved, ...patch }, patch)).toBe(true);
});

it('leaves a notice unread after failed receipt and refresh, then preserves the confirmed receipt', async () => {
  const { api, send } = await session();
  const notice = { id: 'n', organizationId: 'org', data: { locationId: 'loc' }, read: false };
  send
    .mockResolvedValueOnce(Response.json([notice]))
    .mockRejectedValueOnce(lost)
    .mockRejectedValueOnce(lost)
    .mockResolvedValueOnce(Response.json({ updated: 1 }));
  const page = await readInboxPage(api, salon);
  const mark = () => api.markNotificationsRead({ ids: ['n'] });
  await expect(mark()).rejects.toBeInstanceOf(OfflineError);
  const controller = screenRead(() => {});
  await expect(readInboxPage(api, salon, undefined, controller.signal)).rejects.toBeInstanceOf(
    OfflineError,
  );
  expect(page.notices).toEqual([notice]);
  controller.abort();
  await expect(mark()).resolves.toEqual({ updated: 1 });
  const read = { ...page.notices[0]!, read: true };
  expect(preserveReadReceipts(page.notices, [read])).toEqual([read]);
});
