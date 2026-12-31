import React, { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type StaffStatement } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MyClientsScreen } from '../src/screens/MyClientsScreen';
import { MyStatementSection } from '../src/screens/MyStatementSection';
import { statementLabels } from '../src/screens/myStatementLabels';

type Control = {
  children?: ReactNode;
  role?: string;
  style?: { minWidth?: number; flex?: number };
  numberOfLines?: number;
  allowFontScaling?: boolean;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  label?: string;
  id?: string;
  onChangeText?: (value: string) => void;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function MockElement(props: Control) {
  React.useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  Text: MockElement,
  View: MockElement,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: MockElement,
  Card: MockElement,
  Heading: MockElement,
  Pressable: MockElement,
  LoadingCards: MockElement,
  ErrorText: MockElement,
}));
vi.mock('../src/formFields', () => ({ FormField: MockElement }));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: MockElement }));
vi.mock('../src/screens/ClientScreen', () => ({ ClientScreen: MockElement }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
const t = DICTIONARIES.en;
const labels = statementLabels.en;
const location = { orgId: 'org', locationId: 'loc' };
const props = { api, t, locale: 'en' as const };

beforeEach(() => {
  vi.useFakeTimers();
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
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function statuses() {
  return [...mounted].filter((c) => c.role === 'status').map((c) => c.children);
}
async function clients() {
  await act(async () =>
    root.render(
      h(MyClientsScreen, {
        ...props,
        salon: {
          ...location,
          orgName: 'Studio',
          locationName: 'Salon',
          city: 'Warsaw',
          currency: 'PLN',
          role: 'staff',
        },
        onBack: vi.fn(),
        timeZone: 'Europe/Warsaw',
      }),
    ),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}
async function search(value: string) {
  act(() =>
    [...mounted].find((c) => c.accessibilityLabel === t.mySpace.clientName)!.onChangeText!(value),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

it('restores the empty salon status after clearing an unsuccessful search', async () => {
  vi.spyOn(api, 'myClients').mockResolvedValue({ items: [], total: 0 });
  await clients();
  expect(statuses()).toEqual([t.mySpace.noClients]);
  await search('Maria');
  expect(statuses()).toEqual([t.mySpace.nobody]);
  await search('');
  expect(statuses()).toEqual([t.mySpace.noClients]);
  expect([...mounted].some((c) => c.label === t.mySpace.more || c.label === t.retry)).toBe(false);
});

it('removes stale rows and pagination on a miss and opens the right long name after clearing', async () => {
  const prefix = 'Aleksandra Maria '.repeat(5);
  const items = ['Kowalska', 'Kowalczyk'].map((id) => ({
    id,
    name: prefix + id,
    visits: 2,
    lastVisitAt: '2026-12-20T12:00:00Z',
  }));
  const page = { items, total: 31 };
  vi.spyOn(api, 'myClients')
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ items: [], total: 0 })
    .mockResolvedValueOnce(page);
  await clients();
  const rows = () => [...mounted].filter((c) => c.accessibilityRole === 'button');
  expect(rows()).toHaveLength(2);
  expect([...mounted].some((c) => c.label === t.mySpace.more)).toBe(true);
  await search('Missing');
  expect(statuses()).toEqual([t.mySpace.nobody]);
  expect(rows()).toHaveLength(0);
  expect([...mounted].some((c) => c.label === t.mySpace.more)).toBe(false);
  await search('');
  expect(statuses()).toEqual([]);
  for (const { name } of items) {
    const text = [...mounted].find((c) => c.children === name);
    expect(text).toBeDefined();
    expect(text?.numberOfLines).toBeUndefined();
    expect(text?.allowFontScaling).not.toBe(false);
    const person = [...mounted].find((c) =>
      React.Children.toArray(c.children).some(
        (child) => React.isValidElement<Control>(child) && child.props.children === name,
      ),
    );
    expect(person?.style).toMatchObject({ flex: 1, minWidth: 0 });
    expect(rows().filter((c) => c.accessibilityLabel?.startsWith(name + ', '))).toHaveLength(1);
  }
  act(() =>
    rows().find((c) => c.accessibilityLabel?.startsWith(prefix + 'Kowalczyk,'))!.onPress!(),
  );
  expect([...mounted].some((c) => c.id === 'Kowalczyk')).toBe(true);
});

const empty: StaffStatement = {
  month: '2026-12',
  staffName: 'Anna',
  currency: 'PLN',
  visits: 0,
  revenueGrosze: 0,
  commissionPercent: null,
  commissionGrosze: 0,
  productsGrosze: 0,
  productCommissionPercent: 0,
  productCommissionGrosze: 0,
  tipsGrosze: 0,
  payoutGrosze: 0,
};
async function statement() {
  await act(async () =>
    root.render(h(MyStatementSection, { ...props, ...location, today: '2027-01-03' })),
  );
}
function actionButton(action: string) {
  const button = [...mounted].find((c) => c.a11yLabel === labels.title + ', ' + action);
  return button!.onPress!;
}

it('keeps January empty when the December payout arrives late', async () => {
  let finish!: (row: StaffStatement) => void;
  const read = vi
    .spyOn(api, 'myStatement')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ ...empty, month: '2027-01' });
  await statement();
  expect(statuses()).toEqual([t.loading]);
  await act(async () => actionButton(t.day.nextMonth)());
  expect(read.mock.calls.map((call) => call[2])).toEqual(['2026-12', '2027-01']);
  expect(read.mock.calls[0]?.[3]?.aborted).toBe(true);
  expect(statuses()).toEqual([labels.empty]);
  await act(async () => finish({ ...empty, visits: 1, payoutGrosze: 12000 }));
  expect(statuses()).toEqual([labels.empty]);
  expect([...mounted].some((c) => c.accessibilityLabel?.startsWith(labels.payout))).toBe(false);
});

it('replaces an invalid statement with the empty status after a double tap on retry', async () => {
  const read = vi
    .spyOn(api, 'myStatement')
    .mockResolvedValueOnce({ ...empty, visits: NaN })
    .mockResolvedValueOnce(empty);
  await statement();
  expect([...mounted].some((c) => c.accessibilityRole === 'alert')).toBe(true);
  expect(statuses()).toEqual([]);
  const retry = actionButton(t.retry);
  await act(async () => {
    retry();
    retry();
  });
  expect(read.mock.calls.map((call) => call[2])).toEqual(['2026-12', '2026-12']);
  expect(statuses()).toEqual([labels.empty]);
  expect([...mounted].some((c) => c.accessibilityRole === 'alert' || c.label === t.retry)).toBe(
    false,
  );
});
