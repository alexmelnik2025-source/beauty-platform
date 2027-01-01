import { expect, it, vi } from 'vitest';
import { ClientApi, setRequestLocale } from '../src/api';
import { formFailure } from '../src/errors';
import { en } from '../src/locales/en';

const store = () => ({ get: async () => null, set: async () => {} });
const locales = [
  'pl',
  'en',
  'uk',
  'ru',
  'sq',
  'tr',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
] as const;

it('sends the selected language on the next guest or signed-in request', async () => {
  const fetchFn = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({}));
  const api = new ClientApi('https://api.test', store(), fetchFn);
  const lastHeaders = () => new Headers(fetchFn.mock.lastCall?.[1]?.headers);

  for (const locale of locales) {
    setRequestLocale(locale);
    await api.directory({});
    expect(lastHeaders().get('Accept-Language')).toBe(locale);
    expect(lastHeaders().has('Authorization')).toBe(false);
  }

  fetchFn.mockResolvedValueOnce(Response.json({ token: 'session', person: { locale: 'tr' } }));
  await api.verifyCode('anna@example.com', '123456', 'tr');
  for (const locale of locales) {
    await api.setLocale(locale);
    expect(lastHeaders().get('Accept-Language')).toBe(locale);
    await api.me();
    expect(lastHeaders().get('Accept-Language')).toBe(locale);
    expect(lastHeaders().get('Authorization')).toBe('Bearer session');
  }
});

it('offers a retry when a signed-in profile response breaks after HTTP 200', async () => {
  const person = { id: 'p1', locale: 'en' };
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const partial = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller;
        stream.enqueue(new TextEncoder().encode('{"id":'));
      },
    }),
  );
  const fetchFn = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ token: 'session', person }))
    .mockResolvedValueOnce(partial)
    .mockResolvedValueOnce(Response.json(person));
  const api = new ClientApi('https://api.test', store(), fetchFn);
  await api.verifyCode('anna@example.com', '123456', 'en');
  const retry = () => api.me();
  const feedback = retry().then(
    () => {
      throw new Error('Expected the interrupted read to fail');
    },
    (error: unknown) => formFailure(error, en, retry),
  );
  await vi.waitFor(() => expect(partial.bodyUsed).toBe(true));
  stream.error(new TypeError('Connection reset'));

  const failure = await feedback;
  expect(failure.message).toBe(en.error.network);
  expect(fetchFn).toHaveBeenCalledTimes(2);
  await expect(failure.retry?.()).resolves.toEqual(person);
});
