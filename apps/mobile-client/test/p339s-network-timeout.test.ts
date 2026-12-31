import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

afterEach(() => vi.useRealTimers());

it('Z1: a timed-out language PATCH can still overwrite a later choice', async () => {
  vi.useFakeTimers();
  const firstWrite = Promise.withResolvers<void>();
  const profile = { id: 'p1', email: 'client@example.com', locale: 'ru' };
  const api = new ClientApi(
    'https://api.test',
    { get: async () => 'session', set: async () => {} },
    async (url, init) => {
      expect(url).toBe('https://api.test/v1/client/me');
      if (init?.method === 'PATCH') {
        const { locale } = JSON.parse(String(init.body));
        // Delay the write itself, not just delivery of its response.
        if (locale === 'pl') await firstWrite.promise;
        init.signal?.throwIfAborted();
        profile.locale = locale;
      }
      return Response.json(profile);
    },
  );
  await api.restore();

  const pending = api.setLocale('pl');
  const result = withNetworkTimeout(pending);
  vi.advanceTimersByTime(30_000);
  await expect(result).rejects.toThrow('Network request timed out');

  await api.setLocale('en');
  expect((await api.me()).locale).toBe('en');
  firstWrite.resolve();
  await expect(pending).resolves.toMatchObject({ locale: 'pl' });
  expect((await api.me()).locale).toBe('pl');
});
