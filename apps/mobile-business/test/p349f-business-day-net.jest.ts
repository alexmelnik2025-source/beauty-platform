import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { TextProps, ViewStyle } from 'react-native';
import type { DayNet } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { reportMoney } from '../src/reports';
import { DayNetSummary } from '../src/screens/DayNetSummary';
import { dayReportWords } from '../src/screens/dayReportWords';
import { rateStepWords } from '../src/screens/rateStepWords';

const texts = new Set<TextProps>();
type Button = {
  children: ReactNode;
  onPress: () => void;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  style: ViewStyle[];
};
const buttons = new Set<Button>();
function useMounted<T>(set: Set<T>, props: T) {
  useLayoutEffect(() => {
    set.add(props);
    return () => {
      set.delete(props);
    };
  }, [set, props]);
}
function MockText(props: TextProps) {
  useMounted(texts, props);
  return null;
}
function MockButton(props: Button) {
  useMounted(buttons, props);
  return props.children;
}
function MockContainer({ children }: { children: ReactNode }) {
  return children;
}
const screen = { width: 320, fontScale: 2 };
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => screen,
  Text: MockText,
  View: MockContainer,
  ScrollView: MockContainer,
  Modal: MockContainer,
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: MockContainer }));
jest.mock('../src/ui', () => ({ colors: {}, Card: MockContainer, Pressable: MockButton }));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const empty: DayNet['services'] = {
  grossGrosze: 0,
  vatGrosze: null,
  withoutVatGrosze: null,
  commissionPercent: null,
  commissionGrosze: 0,
  netGrosze: 0,
  vatPercent: null,
  commissionBase: 'gross',
  monthTopUpGrosze: 0,
  purchaseCostGrosze: 0,
  lines: [],
};
const day: DayNet = {
  date: '2026-12-31',
  currency: 'PLN',
  vatConfigured: true,
  vatPayer: false,
  netGrosze: 0,
  revenueGrosze: 0,
  payments: [],
  vatGrosze: null,
  commissionGrosze: 0,
  monthTopUpGrosze: 0,
  purchaseCostGrosze: 0,
  productsWithoutCost: 0,
  services: empty,
  products: empty,
  tipsGrosze: 0,
  vouchersSoldGrosze: 0,
  deliveryFeesGrosze: 0,
};
const money = reportMoney('PLN', 'pl');
const render = (net: DayNet) =>
  act(async () =>
    root.render(
      createElement(DayNetSummary, {
        net,
        locale: 'pl',
        t: DICTIONARIES.pl,
        money,
      }),
    ),
  );
const labels = () => [...texts].map((t) => t.accessibilityLabel).filter(Boolean);
const headers = () =>
  [...texts].filter((t) => t.accessibilityRole === 'header').map((t) => t.children);
async function openCategory(index: number) {
  const button = [...buttons][index];
  expect(button?.accessibilityRole).toBe('button');
  await act(async () => {
    button!.onPress();
  });
}

it('opens both zero balances as header-only categories without a sales drill-down', async () => {
  await render(day);
  expect(labels()).toEqual([money(0), money(0), money(0) + '\u00a0›', money(0) + '\u00a0›']);
  await openCategory(0);
  expect(headers()).toEqual([dayReportWords.pl.services, dayReportWords.pl.products]);
  expect([...texts].map((t) => t.children)).not.toContain(rateStepWords.pl.topUp);
  expect([...buttons].filter((b) => !b.accessibilityLabel)).toHaveLength(2);
});

it('shows reversed VAT, commission and stock cost as credits against a refund-only loss', async () => {
  const refund = {
    ...empty,
    grossGrosze: -12300,
    vatGrosze: -2300,
    withoutVatGrosze: -10000,
    commissionGrosze: -1200,
    purchaseCostGrosze: -4000,
    netGrosze: -4800,
  };
  await render({
    ...day,
    vatPayer: true,
    revenueGrosze: -12300,
    payments: [{ method: 'card', amountGrosze: -12300 }],
    vatGrosze: -2300,
    commissionGrosze: -1200,
    purchaseCostGrosze: -4000,
    netGrosze: -4800,
    products: refund,
  });
  const credits = [2300, 1200, 4000].map((n) => '+\u00a0' + money(n));
  const loss = '−\u00a0' + money(4800);
  expect(labels()).toEqual([money(-12300), ...credits, money(0) + '\u00a0›', loss + '\u00a0›']);
  await openCategory(1);
  expect(labels().slice(-5)).toEqual([money(-12300), ...credits, loss]);
});

it('keeps the only available category readable when payments and sales have holes', async () => {
  const partial = {
    ...day,
    payments: [null, { method: 'cash' }, { method: 'card', amountGrosze: 735 }],
    products: null,
    services: { ...empty, grossGrosze: 735, netGrosze: 735, lines: [null] },
  };
  await render(partial as unknown as DayNet);
  expect(labels()).toEqual(expect.arrayContaining([money(735), money(735) + '\u00a0›']));
  expect(labels().filter((label) => label === '—')).toHaveLength(2);
  expect(buttons.size).toBe(1);
  await openCategory(0);
  expect(headers()).toEqual([dayReportWords.pl.services]);
  expect(labels().slice(-3)).toEqual([money(735), money(0), money(735)]);
});

it('allows 200% text and keeps every grosz in the spoken and wrapping amounts at 320px', async () => {
  const amount = 9_007_199_254_740_981;
  await render({
    ...day,
    revenueGrosze: amount,
    netGrosze: amount,
    payments: [{ method: 'cash', amountGrosze: amount }],
    services: { ...empty, grossGrosze: amount, netGrosze: amount },
  });
  // Jest has no native layout engine. Check the row and text constraints that allow wrapping.
  expect([...buttons][0]?.style).toContainEqual(expect.objectContaining({ flexWrap: 'wrap' }));
  const spoken = '90\u00a0071\u00a0992\u00a0547\u00a0409,81\u00a0zł';
  const visible = '90\u00a0\u200b071\u00a0\u200b992\u00a0\u200b547\u00a0\u200b409,81 zł';
  for (const suffix of ['', '\u00a0›']) {
    const text = [...texts].find((t) => t.accessibilityLabel === spoken + suffix);
    expect(text?.children).toBe(visible + suffix);
    expect(text?.allowFontScaling).not.toBe(false);
    expect(text?.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(screen.fontScale);
    expect(text?.numberOfLines ?? 0).toBe(0);
  }
});
