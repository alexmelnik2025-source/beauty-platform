import { expect, it, vi } from 'vitest';
import { ClientApi, type ClientLoyaltyCard } from '../src/api';
import { readTab } from '../src/screens/VisitsScreen';

vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/VisitScreen', () => ({ VisitScreen: () => null }));

it('releases a stalled bonus read and accepts a fresh balance on retry', async () => {
  vi.useFakeTimers();
  try {
    const stalled = Promise.withResolvers<{ items: ClientLoyaltyCard[] }>();
    const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
    const loyalty = vi
      .spyOn(api, 'loyalty')
      .mockReturnValueOnce(stalled.promise)
      .mockResolvedValueOnce({ items: [] });
    const failure = expect(readTab(api, 'bonuses', vi.fn())).rejects.toThrow(TypeError);
    await vi.advanceTimersByTimeAsync(30_000);
    await failure;
    await expect(readTab(api, 'bonuses', vi.fn())).resolves.toEqual({ tab: 'bonuses', items: [] });
    stalled.resolve({ items: [] });
    expect(loyalty).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
