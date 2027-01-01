import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  changeFavorite,
  favoriteFailure,
  registerFavoriteSession,
  removeEntry,
} from '../src/screens/FavoritesView';
import { readTab } from '../src/screens/VisitsScreen';

vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/VisitScreen', () => ({ VisitScreen: () => null }));

afterEach(() => {
  vi.useRealTimers();
});

async function session() {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ locale: 'en' }));
  const api = new ClientApi('', { get: async () => 'test', set: vi.fn() }, request);
  await api.restore();
  request.mockClear();
  return { api, request };
}

it('releases stalled hearts, removals and favorites reads after 30 seconds', async () => {
  vi.useFakeTimers();
  const { api, request } = await session();
  request.mockImplementation(() => new Promise(() => {}));
  const results = [
    changeFavorite(api, 'dk', false),
    changeFavorite(api, 'dk', true),
    removeEntry(api, 'upcoming', 'entry'),
    readTab(api, 'favorites', vi.fn()),
  ].map((p) => p.catch((error) => favoriteFailure(api, error, DICTIONARIES.en)));
  await vi.advanceTimersByTimeAsync(30000);
  expect(await Promise.all(results)).toEqual(Array(4).fill(DICTIONARIES.en.error.network));
});

it('retries the same PUT after losing the save response', async () => {
  const { api, request } = await session();
  request
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await expect(changeFavorite(api, 'dk', false)).rejects.toThrow(TypeError);
  await changeFavorite(api, 'dk', false);
  expect(request.mock.calls.map(([url, opts]) => [url, opts?.method])).toEqual(
    Array(2).fill(['/v1/client/favorites/dk', 'PUT']),
  );
});

it.each(['favorites', 'upcoming'] as const)(
  'checks the %s list before accepting a 404 on retry',
  async (tab) => {
    const { api, request } = await session();
    const missing = () => Response.json({}, { status: 404 });
    request
      .mockRejectedValueOnce(new TypeError())
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(Response.json({ items: [{ id: 'other', slug: 'other' }] }))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(Response.json({ items: [{ id: 'dk', slug: 'dk' }] }));
    await expect(removeEntry(api, tab, 'dk')).rejects.toThrow(TypeError);
    await expect(removeEntry(api, tab, 'dk')).resolves.toBeUndefined();
    expect(request.mock.calls[2]?.[0]).toBe(
      '/v1/client/' + (tab === 'favorites' ? 'favorites' : 'waitlist'),
    );
    await expect(removeEntry(api, tab, 'dk')).rejects.toMatchObject({ status: 404 });
  },
);

it('returns to guest mode on an expired session without a generic error', async () => {
  const { api, request } = await session();
  const end = vi.fn();
  const unsubscribe = registerFavoriteSession(api, end);
  request.mockResolvedValueOnce(Response.json({}, { status: 401 }));
  const message = await changeFavorite(api, 'dk', false).catch((error) =>
    favoriteFailure(api, error, DICTIONARIES.en),
  );
  expect(message).toBe('');
  expect(api.signedIn).toBe(false);
  expect(end).toHaveBeenCalledOnce();
  unsubscribe();
});
