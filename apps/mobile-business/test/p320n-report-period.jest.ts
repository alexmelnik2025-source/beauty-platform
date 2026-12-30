import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode, type ComponentProps } from 'react';
import { BusinessNetwork } from '../src/network';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import type { FormField } from '../src/formFields';
import { ReportPeriodForm } from '../src/screens/ReportPeriodForm';
import { ReportList, ShowAllLabel } from '../src/screens/ReportList';
import { reportLabels } from '../src/screens/reportLabels';
import { MenuDetail } from '../src/screens/MenuDetail';

type Control = {
  accessibilityLabel: string;
  accessibilityRole: string;
  onPress: () => Promise<void>;
  children: ReactNode;
};
const fields = new Map<string, ComponentProps<typeof FormField>>();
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
jest.mock('../src/formFields', () => ({
  FormField: (props: ComponentProps<typeof FormField>) => {
    fields.set(props.accessibilityLabel!, props);
    return null;
  },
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
  fields.clear();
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
  it('rejects empty and reversed dates, then applies the correction once per double tap', async () => {
    const apply = jest.fn<() => void>();
    render(h(ReportPeriodForm, { t, initial: { from: '', to: '' }, apply }));
    const from = () => fields.get(t.schedule.from)!;
    const to = () => fields.get(t.schedule.to)!;
    for (const label of [
      t.schedule.from,
      t.schedule.to,
      t.reports.showReport,
      t.reports.badDate,
      t.reports.badRange,
    ])
      expect(label).toMatch(/\S/);
    expect(button).toMatchObject({
      accessibilityRole: 'button',
      accessibilityLabel: t.reports.showReport,
    });
    await act(() => button.onPress());
    expect([from().error, to().error]).toEqual([t.reports.badDate, t.reports.badDate]);
    act(() => from().onChangeText!(date));
    expect([from().error, to().error]).toEqual([undefined, t.reports.badDate]);
    act(() => to().onChangeText!('2026-12-24'));
    await act(() => button.onPress());
    expect([from().error, to().error]).toEqual([undefined, t.reports.badRange]);
    expect(apply).not.toHaveBeenCalled();
    act(() => to().onChangeText!(date));
    await act(async () => {
      await Promise.all([button.onPress(), button.onPress()]);
    });
    expect(apply.mock.calls).toEqual([[{ from: date, to: date }]]);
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
