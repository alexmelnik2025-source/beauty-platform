import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { BusinessNetwork } from '../src/network';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { isReportRange, pickReportDay } from '../src/reportCalendar';
import { ReportList, ShowAllLabel } from '../src/screens/ReportList';
import { reportLabels } from '../src/screens/reportLabels';
import { MenuDetail } from '../src/screens/MenuDetail';

type Control = {
  accessibilityLabel: string;
  accessibilityRole: string;
  onPress: () => Promise<void>;
  children: ReactNode;
};
let button: Control;
let list: { data: readonly { id: string }[]; ListEmptyComponent: unknown };
const pass = ({ children }: { children: ReactNode }) => children;
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: (p: Parameters<typeof pass>[0]) => pass(p),
  ScrollView: (p: Parameters<typeof pass>[0]) => pass(p),
  Text: () => null,
  Pressable: (props: Control) => {
    button = props;
    return props.children;
  },
  FlatList: (props: typeof list) => {
    list = props;
    return null;
  },
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
}));
jest.mock('../src/screens/SalonsScreen', () => ({ salonSelectionKey: () => '' }));
jest.mock('../src/screens/ShopOrdersScreen', () => ({ ShopOrdersScreen: () => null }));
jest.mock('../src/screens/StaffShopScreen', () => ({ StaffShopScreen: () => null }));
jest.mock('../src/screens/WaitlistSection', () => ({ WaitlistSection: () => null }));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
function render(node: ReactNode) {
  act(() => root.render(node));
}
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  for (const key of [
    'window',
    'IS_REACT_ACT_ENVIRONMENT',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ])
    Reflect.deleteProperty(globalThis, key);
});

const date = '2026-12-25';
describe.each(['pl', 'en', 'uk', 'ru'] as const)('%s', (locale) => {
  const t = DICTIONARIES[locale];
  it('never offers a report for empty or reversed dates', () => {
    for (const label of [t.schedule.from, t.schedule.to, t.reports.showReport, t.reports.badRange])
      expect(label).toMatch(/\S/);
    expect(isReportRange({ from: null, to: null })).toBe(false);
    const first = pickReportDay({ from: null, to: null }, 'from', date);
    expect(first).toEqual({ draft: { from: date, to: null }, active: 'to' });
    expect(isReportRange(first.draft)).toBe(false);
    // An earlier second day starts the period again instead of reversing it.
    const earlier = pickReportDay(first.draft, first.active, '2026-12-24');
    expect(earlier).toEqual({ draft: { from: '2026-12-24', to: null }, active: 'to' });
    const done = pickReportDay(first.draft, first.active, date);
    expect(done).toEqual({ draft: { from: date, to: date }, active: null });
    expect(isReportRange(done.draft)).toBe(true);
  });
  it('keeps the empty state and exposes the full expansion label after retry', async () => {
    const empty = () => null;
    const label = reportLabels[locale].showAll;
    expect(label).toMatch(/\S/);
    const show = (data: readonly { id: string }[]) =>
      render(
        h(
          ShowAllLabel.Provider,
          { value: label },
          h(ReportList<{ id: string }>, {
            data,
            renderItem: () => null,
            ListEmptyComponent: empty,
          }),
        ),
      );
    show([]);
    expect(list).toMatchObject({ data: [], ListEmptyComponent: empty });
    const data = Array.from({ length: 6 }, (_, i) => ({ id: String(i) }));
    const network = new BusinessNetwork();
    const read = jest
      .fn<(url: string) => Promise<Response>>()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(Response.json({ unbookedServices: data }));
    const api = new BusinessApi(
      '',
      { get: async () => 'refresh', set: async () => {} },
      (url) =>
        url === '/v1/auth/refresh'
          ? Promise.resolve(Response.json({ accessToken: 'access', refreshToken: 'refresh' }))
          : read(url),
      undefined,
      network,
    );
    const offline = new Promise<void>((resolve) => {
      const unsubscribe = network.subscribe(() => {
        if (network.snapshot()?.retry) {
          unsubscribe();
          resolve();
        }
      });
    });
    const report = api.report('org', 'loc', date, date);
    await offline;
    expect(list.data).toEqual([]);
    network.snapshot()!.retry!();
    show((await report).unbookedServices);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1]).toEqual(read.mock.calls[0]);
    expect(list.data).toEqual(data.slice(0, 5));
    expect(button).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: label });
    await act(() => button.onPress());
    expect(list.data).toEqual(data);
  });
  it('keeps the entire long waitlist back label accessible', async () => {
    expect(t.shop.back).toMatch(/\S/);
    const back = Array(6).fill(t.shop.back).join(' ');
    const onBack = jest.fn<() => void>();
    render(
      h(MenuDetail, {
        page: 'waitlist',
        locale,
        t: { ...t, shop: { ...t.shop, back } },
        onBack,
        date,
        today: date,
        timeZone: 'Europe/Warsaw',
        mayFindClients: true,
        reload: 0,
        onBook: jest.fn(),
        api: new BusinessApi('', { get: async () => null, set: async () => {} }),
        salon: {
          orgId: 'org',
          orgName: 'Salon',
          locationId: 'loc',
          locationName: 'Centre',
          city: 'Warsaw',
          role: 'owner',
          currency: 'PLN',
        },
      }),
    );
    expect(button).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: back });
    await act(() => button.onPress());
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
