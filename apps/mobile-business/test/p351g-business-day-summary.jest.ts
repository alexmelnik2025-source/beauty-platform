import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  Children,
  createElement,
  isValidElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet, type TextProps, type ViewProps } from 'react-native';
import { BusinessApi } from '../src/api';
import { olderReport } from '../src/dayReport';
import { DICTIONARIES } from '../src/i18n';
import { DayReport } from '../src/screens/DayReport';
import { dayReportWords } from '../src/screens/dayReportWords';

// Keep the real report and summary steps. Only record currently mounted native nodes.
type NodeProps = ViewProps & TextProps & { label?: string; onPress?: () => void };
const mockNodes = new Set<NodeProps>();
const mockBack = new Set<() => boolean>();
function useRecord(props: NodeProps) {
  useLayoutEffect(() => {
    mockNodes.add(props);
    return () => {
      mockNodes.delete(props);
    };
  }, [props]);
}
function mockNode(props: NodeProps) {
  useRecord(props);
  return props.children;
}
function mockText(props: NodeProps) {
  useRecord(props);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Text: mockText,
  View: mockNode,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      mockBack.add(handler);
      return { remove: () => mockBack.delete(handler) };
    },
  },
}));
jest.mock('react-native-safe-area-context', () => ({}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: mockNode }));
jest.mock('../src/ui', () => ({
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  colors: {},
  Card: mockNode,
  Pressable: mockNode,
  Button: mockNode,
  ErrorText: mockText,
}));

const t = DICTIONARIES.ru;
const date = '2026-12-31';
const empty = olderReport(
  { date, scope: 'location', staff: [], payments: [], totalGrosze: 0, ownerShareGrosze: 0 },
  null,
  'PLN',
);
const amount = 12345678901;
const large = {
  ...empty,
  revenueGrosze: amount,
  productsGrosze: amount,
  payments: [{ method: 'card', amountGrosze: amount }],
};
const read = jest.fn<() => Promise<unknown>>();
const props: Parameters<typeof DayReport>[0] = {
  api: new BusinessApi('', { get: async () => null, set: async () => {} }),
  salon: {
    orgId: 'o',
    orgName: 'Org',
    locationId: 'l',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
    role: 'owner',
  },
  date,
  t,
  locale: 'ru',
  refresh: 0,
  enabled: true,
  hidden: false,
  refreshProps: {},
  onBack: jest.fn(),
  onVisit: jest.fn(),
};
let root: { render(node: ReactNode): void; unmount(): void };
const render = (change: Partial<typeof props> = {}) =>
  act(async () => root.render(createElement(DayReport, { ...props, ...change })));
const find = (id: string) => [...mockNodes].find((node) => node.testID === id);
const press = (id: string) => act(async () => find(id)!.onPress!());
const hasText = (value: string) => [...mockNodes].some((node) => node.children === value);
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = jest
    .requireActual<{ createRoot(container: object): typeof root }>('react-dom/client')
    .createRoot({
      nodeType: 11,
      addEventListener: () => {},
      ownerDocument: { addEventListener: () => {} },
    });
  Object.assign(props.api, { authed: read.mockReset() });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  expect(mockBack.size).toBe(0);
});

it('returns from an empty team to the same mounted day with a single hardware Back', async () => {
  read.mockResolvedValue(empty);
  await render();
  await press('day-top');
  expect(hasText(t.accounting.empty)).toBe(true);
  expect(find('day-summary-scroll')).toBeDefined();
  expect(find('day-summary-screen')).toMatchObject({
    'aria-hidden': true,
    importantForAccessibility: 'no-hide-descendants',
    pointerEvents: 'none',
  });
  expect(find('day-team-screen')?.pointerEvents).toBe('auto');
  expect(mockBack.size).toBe(1);
  await act(async () => {
    expect([...mockBack][0]!()).toBe(true);
  });
  expect(find('day-team-screen')).toBeUndefined();
  expect(find('day-summary-screen')).toMatchObject({ 'aria-hidden': false, pointerEvents: 'auto' });
  expect(read).toHaveBeenCalledTimes(1);
});

it('preserves every grosz and offers line breaks without reading break marks aloud', async () => {
  read.mockResolvedValue(large);
  await render();
  const spoken = '123\u00a0456\u00a0789,01\u00a0zł';
  expect(find('day-top')?.accessibilityLabel).toContain(spoken);
  const value = [...mockNodes].find((node) => node.accessibilityLabel === spoken);
  expect(value?.children).toBe('123\u00a0\u200b456\u00a0\u200b789,01 zł');
  expect(value?.numberOfLines).toBeUndefined();
});

it('keeps the team open and the prior total intact when a refresh lacks revenue', async () => {
  read.mockResolvedValueOnce(large).mockResolvedValueOnce({ ...empty, revenueGrosze: undefined });
  await render();
  await press('day-top');
  await render({ refresh: 1 });
  expect(find('day-team-screen')?.['aria-hidden']).toBe(false);
  expect([...mockNodes].some((node) => node.label === t.retry)).toBe(true);
  await press('day-team-back');
  expect(find('day-top')?.accessibilityLabel).toContain('789,01');
});

it('ignores a superseded read of the same day while a visit covers the summary', async () => {
  let finish!: (data: typeof large) => void;
  read
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(empty);
  await render();
  await render({ refresh: 1, hidden: true });
  expect(find('day-top')?.accessibilityLabel).toContain('0\u00a0zł');
  await act(async () => finish(large));
  expect(mockBack.size).toBe(0);
  expect(find('day-summary-screen')?.pointerEvents).toBe('none');
  await render({ refresh: 1 });
  expect(find('day-top')?.accessibilityLabel).toContain('0\u00a0zł');
  expect(mockBack.size).toBe(1);
  expect(read).toHaveBeenCalledTimes(2);
});

it('allows the sale heading and item to wrap at 320px with 200% font scaling', async () => {
  const name = 'Long product name for a small screen';
  read.mockResolvedValue({
    ...large,
    sale: {
      revenueGrosze: amount,
      payments: large.payments,
      quantity: 1,
      netGrosze: null,
      purchaseCostGrosze: null,
      rows: [
        {
          id: 'r',
          time: '12:00',
          source: 'counter',
          items: [{ name, quantity: 1 }],
          amountGrosze: amount,
        },
      ],
    },
  });
  await render();
  await press('day-top');
  await press('day-sale-card');
  expect(find('day-sale-scroll')).toBeDefined();
  const heading = [...mockNodes].find(
    (node) => node.accessibilityRole === 'header' && node.children === dayReportWords.ru.sale,
  );
  expect(heading).toBeDefined();
  expect(heading?.allowFontScaling).not.toBe(false);
  expect(heading?.numberOfLines).toBeUndefined();
  const itemRow = [...mockNodes].find((node) =>
    Children.toArray(node.children).some(
      (child) => isValidElement<TextProps>(child) && child.props.children === name,
    ),
  );
  expect(StyleSheet.flatten(itemRow?.style)?.flexBasis).toBe('100%');
});
