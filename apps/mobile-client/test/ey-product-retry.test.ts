import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type VisitProducts } from '../src/api';
import { reserveOne } from '../src/screens/VisitProductsCard';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../src/ui', () => ({ colors: {} }));

afterEach(() => vi.useRealTimers());

const empty: VisitProducts = {
  canChange: true,
  currency: 'PLN',
  totalGrosze: 0,
  available: [],
  reservations: [],
};
const reserved: VisitProducts = {
  ...empty,
  totalGrosze: 1200,
  reservations: [
    {
      id: 'new',
      productId: 'oil',
      name: 'Oil',
      quantity: 1,
      status: 'reserved',
      createdAt: '2026-11-30T12:00:00Z',
      photoId: null,
      unitPriceGrosze: 1200,
      totalGrosze: 1200,
    },
  ],
};

it.each(['before sending', 'after a lost confirmation'])(
  'retries a stalled read %s',
  async (stage) => {
    vi.useFakeTimers();
    const api = new ClientApi('', { get: async () => null, set: async () => {} });
    const sent = stage === 'after a lost confirmation';
    let finishOldRead!: (list: VisitProducts) => void;
    const get = vi
      .spyOn(api, 'visitProducts')
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishOldRead = resolve;
        }),
      )
      .mockResolvedValue(sent ? reserved : empty);
    const post = vi.spyOn(api, 'reserveProduct').mockResolvedValue(reserved);
    const reserve = reserveOne(api, 'visit', 'oil', sent ? empty : undefined);
    if (sent) {
      post.mockRejectedValueOnce(new TypeError('lost confirmation'));
      await expect(reserve(false)).rejects.toThrow('lost confirmation');
    }

    const timeout = expect(reserve(sent)).rejects.toBeInstanceOf(TypeError);
    await vi.advanceTimersByTimeAsync(30_000);
    await timeout;
    expect(post).toHaveBeenCalledTimes(sent ? 1 : 0);
    await expect(reserve(true)).resolves.toEqual(reserved);
    finishOldRead(empty);
    expect(get).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledExactlyOnceWith('visit', 'oil');
  },
);
