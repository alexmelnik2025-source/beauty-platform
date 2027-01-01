import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { readTab } from '../src/screens/VisitsScreen';

vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/VisitScreen', () => ({}));

it.each([
  ['bonuses', 'loyalty', {}],
  ['bonuses', 'loyalty', { items: [{ coupons: [], history: [] }] }],
  ['vouchers', 'vouchers', { items: null }],
  ['vouchers', 'vouchers', { items: [{}] }],
  ['vouchers', 'vouchers', { items: [], orders: {} }],
] as const)('allows retry after an incomplete %s response (%#)', async (tab, method, broken) => {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, method)
    .mockResolvedValueOnce(broken as never)
    .mockResolvedValue({ items: [], orders: [] });
  const read = () => readTab(api, tab, () => api.appointments('past'));
  await expect(read()).rejects.toThrow();
  await expect(read()).resolves.toMatchObject({ tab, items: [] });
});
