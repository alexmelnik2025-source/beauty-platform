import { afterEach, expect, it, vi } from 'vitest';
import type { ClientAppointment } from '../src/api';
import { favoriteSpecialists, recentSpecialists } from '../src/favorite';
import { savedReducer } from '../src/screens/market/useSavedProducts';
import { readWishPhoto, remainingWishUploads } from '../src/wishes';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
afterEach(() => vi.unstubAllGlobals());

const initial = { ids: [], loaded: false, dirty: false };

it('does not overwrite storage after a double tap cancels out during a failed read', () => {
  const once = savedReducer(initial, { toggle: 'tea' });
  const twice = savedReducer(once, { toggle: 'tea' });
  expect(savedReducer(twice, { load: [] })).toEqual({ ...initial, loaded: true });
  expect(savedReducer(twice, { load: ['tea'] }).ids).toEqual(['tea']);
});

it('ignores a repeated load after applying the pending taps', () => {
  const tapped = savedReducer(initial, { toggle: 'tea' });
  const loaded = savedReducer(tapped, { load: ['tea', 'milk'] });
  expect(loaded.ids).toEqual(['milk']);
  expect(savedReducer(loaded, { load: ['tea', 'milk'] })).toEqual(loaded);
});

it('counts each appointment once when a page of history arrives twice', () => {
  function visit(id: string, staffId: string, start: string) {
    return {
      id,
      start,
      status: 'completed',
      salon: { name: 'Salon' },
      service: { name: 'Cut' },
      staff: { id: staffId, displayName: staffId },
      bookAgain: { slug: 'salon', serviceId: 'cut', staffId },
    } as ClientAppointment;
  }
  const old = visit('1', 'A', '2026-01-01');
  const past = [old, visit('2', 'B', '2026-01-02'), { ...old }];
  expect(favoriteSpecialists(past)[0]).toMatchObject({ staffName: 'B', visits: 1 });
  expect(recentSpecialists(past).map((s) => s.visits)).toEqual([1, 1]);
});

it('discards a late photo even if the transport ignores cancellation after an offline retry', async () => {
  const controller = new AbortController();
  const asset = { uri: 'local' };
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response('photo')),
  );
  await expect(readWishPhoto(asset, controller.signal)).rejects.toThrow('offline');
  const retry = readWishPhoto(asset, controller.signal);
  controller.abort();
  await expect(retry).rejects.toMatchObject({ name: 'AbortError' });
});

it('keeps the pending photo if the refresh has no valid new id', () => {
  const pending = [{ uri: 'local', width: 1, height: 1 }];
  for (const refreshed of [null, [{ id: 1 }], [{ id: ' old ' }]] as unknown as { id: string }[][]) {
    expect(remainingWishUploads(pending, ['old'], refreshed)).toEqual(pending);
  }
});
