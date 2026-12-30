import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useEffect, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MenuDetail, type DetailPage } from '../src/screens/MenuDetail';
import { TabPageContext } from '../src/tabPage';

const handlers = new Set<() => boolean>();
const mounted = vi.fn();
const disposed = vi.fn();

function useScreen(screen: DetailPage) {
  useEffect(() => {
    mounted(screen);
    return () => {
      disposed(screen);
    };
  }, [screen]);
  return null;
}

vi.mock('../src/screens/ShopOrdersScreen', () => ({ ShopOrdersScreen: () => useScreen('orders') }));
vi.mock('../src/screens/StaffShopScreen', () => ({ StaffShopScreen: () => useScreen('shop') }));
vi.mock('../src/screens/WaitlistSection', () => ({ WaitlistSection: () => null }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      handlers.add(handler);
      return { remove: () => handlers.delete(handler) };
    },
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  expect(handlers.size).toBe(0);
});

const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'staff' as const,
  currency: 'PLN',
  city: 'Łódź',
  orgName: 'Studio',
  locationName: 'Studio',
};
const props = {
  api: new BusinessApi('', { get: async () => null, set: async () => {} }),
  salon,
  locale: 'pl' as const,
  t: DICTIONARIES.pl,
  onBack: vi.fn(),
  date: '2026-12-29',
  today: '2026-12-29',
  timeZone: 'Europe/Warsaw',
  mayFindClients: false,
  reload: 0,
  onBook: vi.fn(),
};
function show(page: DetailPage, choice = salon, active = true) {
  act(() =>
    root.render(
      createElement(
        TabPageContext.Provider,
        { value: { active, setNested: vi.fn() } },
        createElement(MenuDetail, { ...props, page, salon: choice }),
      ),
    ),
  );
}

it.each(['shop', 'orders'] as const)(
  'isolates %s state across locations, organizations and tab exits',
  (page) => {
    show(page);
    show(page, { ...salon });
    expect(mounted.mock.calls).toEqual([[page]]);
    const next = { ...salon, locationId: 'other' };
    show(page, next);
    expect(disposed.mock.calls).toEqual([[page]]);
    show(page, { ...next, orgId: 'other' });
    expect(disposed).toHaveBeenCalledTimes(2);
    expect(mounted).toHaveBeenCalledTimes(3);
    show(page, salon, false);
    expect(disposed).toHaveBeenCalledTimes(3);
    expect(mounted).toHaveBeenCalledTimes(3);
    expect(handlers.size).toBe(0);
  },
);

it('leaves back navigation to the staff shop and restores a single handler for orders', () => {
  show('orders');
  expect(handlers.size).toBe(1);
  show('shop');
  expect(handlers.size).toBe(0);
  show('orders');
  show('orders');
  expect(handlers.size).toBe(1);
  for (const back of handlers) expect(back()).toBe(true);
  expect(props.onBack).toHaveBeenCalledTimes(1);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'announces the visible waitlist back action in %s',
  async (locale) => {
    const { renderToStaticMarkup } = await vi.importActual<{
      renderToStaticMarkup(node: ReactNode): string;
    }>('react-dom/server');
    const t = DICTIONARIES[locale];
    const html = renderToStaticMarkup(
      createElement(MenuDetail, { ...props, page: 'waitlist', locale, t }),
    );
    expect(html).toContain('role="button"');
    expect(html).toContain('aria-label="' + t.shop.back + '"');
    expect(html).toContain('>' + t.shop.back + '<');
  },
);
