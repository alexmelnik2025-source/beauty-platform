import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { readTab } from '../src/screens/VisitsScreen';

vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/VisitScreen', () => ({ VisitScreen: () => null }));

const empty = { items: [] };
const summary = { completed: 1, salons: 1, firstVisitAt: '2026-01-01T10:00:00Z', spent: [] };

it.each([
  ['upcoming', 'appointments', {}],
  ['upcoming', 'waitlist', { items: null }],
  ['past', 'appointments', {}],
  ['past', 'visitSummary', { completed: 1 }],
  ['orders', 'shippingOrders', {}],
  ['orders', 'shippingOrders', { orders: [{ id: 'one' }] }],
] as const)(
  'rejects incomplete %s data from %s and accepts a retry (%#)',
  async (tab, method, broken) => {
    const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
    const reads = {
      appointments: vi.spyOn(api, 'appointments').mockResolvedValue(empty),
      waitlist: vi.spyOn(api, 'waitlist').mockResolvedValue(empty),
      visitSummary: vi.spyOn(api, 'visitSummary').mockResolvedValue(summary),
      shippingOrders: vi.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [] }),
    };
    reads[method].mockResolvedValueOnce(broken as never);
    const load = () => readTab(api, tab, () => api.appointments('past'));
    await expect(load()).rejects.toThrow();
    await expect(load()).resolves.toMatchObject({ tab, items: [] });
  },
);
