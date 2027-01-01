import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { readTab } from '../src/screens/VisitsScreen';

vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/VisitScreen', () => ({}));

it.each([false, true])(
  'reads only the new client’s private tabs after logout (offline: %s)',
  async (offline) => {
    let saved: string | null = 'first';
    const api = new ClientApi(
      '',
      {
        get: async () => saved,
        set: async (value) => {
          saved = value;
        },
      },
      async (url, init) => {
        const path = url.replace('/v1/client/', '');
        if (path === 'auth/verify')
          return Response.json({ token: 'second', person: { id: 'second', locale: 'pl' } });
        if (path === 'auth/logout') {
          if (offline) throw new TypeError('offline');
          return new Response(null, { status: 204 });
        }
        const header = new Headers(init?.headers).get('authorization');
        const owner =
          header === 'Bearer first' ? 'first' : header === 'Bearer second' ? 'second' : null;
        if (!owner) return new Response(null, { status: 401 });
        switch (path) {
          case 'me':
            return Response.json({ id: owner, locale: 'pl' });
          case 'me/summary':
            return Response.json({ completed: 1, spent: [] });
          case 'appointments?scope=past':
          case 'appointments?scope=upcoming':
          case 'waitlist':
            return Response.json({ items: [{ id: owner + '-' + path }] });
          case 'loyalty':
            return Response.json({ items: [{ id: owner, coupons: [], history: [], bonuses: [] }] });
          case 'gift-vouchers':
            return Response.json({ items: [{ id: owner, uses: [] }], orders: [{ id: owner }] });
          case 'favorites':
            return Response.json({ items: [{ slug: owner }] });
          default:
            throw new Error(path);
        }
      },
    );
    async function checkTabs(owner: string) {
      const past = () => api.appointments('past');
      const read = (tab: Parameters<typeof readTab>[1]) => readTab(api, tab, past);
      expect(await read('upcoming')).toMatchObject({
        items: [{ id: owner + '-appointments?scope=upcoming' }],
        waitlist: [{ id: owner + '-waitlist' }],
      });
      expect(await read('past')).toMatchObject({
        items: [{ id: owner + '-appointments?scope=past' }],
      });
      expect(await read('bonuses')).toMatchObject({ items: [{ id: owner }] });
      expect(await read('vouchers')).toMatchObject({
        items: [{ id: owner }],
        orders: [{ id: owner }],
      });
      expect(await read('favorites')).toEqual({ tab: 'favorites', items: [{ slug: owner }] });
    }
    await api.restore();
    await checkTabs('first');
    await api.signOut();
    expect(saved).toBeNull();
    await api.verifyCode('second@example.test', '123456', 'pl');
    expect(saved).toBe('second');
    await checkTabs('second');
  },
);
