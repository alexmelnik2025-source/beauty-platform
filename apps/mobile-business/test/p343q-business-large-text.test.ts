import React, { createElement, type ReactNode } from 'react';
import { StyleSheet, type TextInputProps, type TextProps, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Product } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { DICTIONARIES } from '../src/i18n';
import { BusinessMenu } from '../src/screens/BusinessMenu';
import { ClientsScreen } from '../src/screens/ClientsScreen';
import { ReportsScreen } from '../src/screens/ReportsScreen';
import { reportLabels } from '../src/screens/reportLabels';
import { SalonScreen } from '../src/screens/SalonScreen';
import { StocktakeCard } from '../src/screens/StocktakeCard';

const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const phone = { width: 320, height: 568, fontScale: 2, scale: 1 };
const client = {
  id: 'c',
  name: 'Aleksandra Maria Kowalska-Nowak',
  email: 'aleksandra.kowalska@example.com',
};
let renderRow: ((row: { item: typeof client }) => ReactNode) | undefined;
type Box = { style: ViewStyle; button: boolean };
const fields: { props: TextInputProps; path: Box[] }[] = [];
const labels: { text: ReactNode; props: TextProps; path: Box[] }[] = [];

// Keep the screen, Button and Heading components real. Record the layout constraints
// passed to native hosts, since the server renderer does not perform Yoga layout.
vi.mock('../src/screens/ClientScreen', async (original) => ({
  ...(await original<object>()),
  useClientReadRetry: () => undefined,
}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('react-native-safe-area-context', () => ({}));
vi.mock('react-native', async () => {
  const { createContext, useContext, createElement } = await import('react');
  const Path = createContext<Box[]>([]);
  function Container({
    children,
    style,
    accessibilityRole,
  }: {
    children?: ReactNode;
    style?: ViewStyle | ((state: { pressed: boolean }) => ViewStyle);
    accessibilityRole?: string;
  }) {
    const box = {
      style:
        StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style) ?? {},
      button: accessibilityRole === 'button',
    };
    return createElement(Path.Provider, { value: [...useContext(Path), box] }, children);
  }
  return {
    ...(await vi.importActual<object>('react-native-web')),
    useWindowDimensions: () => phone,
    View: Container,
    Pressable: Container,
    ScrollView: Container,
    FlatList: ({
      ListHeaderComponent,
      renderItem,
      contentContainerStyle,
    }: {
      ListHeaderComponent: ReactNode;
      renderItem: typeof renderRow;
      contentContainerStyle: ViewStyle;
    }) => {
      renderRow = renderItem;
      return createElement(Container, { style: contentContainerStyle }, ListHeaderComponent);
    },
    Modal: () => null,
    TextInput(props: TextInputProps) {
      fields.push({ props, path: useContext(Path) });
      return null;
    },
    Text(props: TextProps) {
      labels.push({ text: props.children, props, path: useContext(Path) });
      return null;
    },
  };
});

beforeEach(() => {
  renderRow = undefined;
  labels.length = 0;
  fields.length = 0;
  vi.stubGlobal('React', React);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  currency: 'PLN',
  city: 'Łódź',
  orgName: 'Studio',
  locationName: 'Studio',
} as const;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const common = { salon, api, onBack: vi.fn(), timeZone: 'Europe/Warsaw' };

function fullText(text: string) {
  const label = labels.find((item) => item.text === text);
  expect(label, text).toBeDefined();
  const { props, path } = label!;
  expect(props.numberOfLines ?? 0, text).toBe(0);
  expect(props.allowFontScaling, text).not.toBe(false);
  const style = StyleSheet.flatten(props.style) ?? {};
  let available = phone.width;
  for (const box of [...path.map((item) => item.style), style]) {
    expect(box.height, text).toBeUndefined();
    expect(box.maxHeight, text).toBeUndefined();
    expect(box.overflow, text).not.toBe('hidden');
    for (const width of [box.width, box.minWidth]) {
      if (typeof width === 'number') expect(width, text).toBeLessThanOrEqual(available);
    }
    const padding = box.paddingHorizontal ?? box.padding ?? 0;
    if (typeof box.width === 'number') available = box.width;
    if (typeof padding === 'number') available -= 2 * padding;
    expect(available, text).toBeGreaterThan(0);
  }
  return { style, path };
}

function button(text: string) {
  const { style, path } = fullText(text);
  const index = path.findLastIndex((box) => box.button);
  expect(index, text).toBeGreaterThanOrEqual(0);
  return { style, control: path[index]!.style, row: path[index - 1]?.style };
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  const props = { ...common, t, locale };
  it(`lets long menu names and navigation labels share space at 320px / 200% (${locale})`, () => {
    const salonName = 'Studio Urody i Pielęgnacji Włosów Aleksandra Kowalska';
    render(
      createElement(BusinessMenu, {
        ...props,
        salonName,
        access: businessMenuAccess('owner'),
        hasProfile: true,
        canChangeSalon: true,
        unread: 120,
        onLocale: vi.fn(),
        open: vi.fn(),
        onSignOut: vi.fn(),
      }),
    );
    expect(fullText(salonName).path.at(-1)?.style).toMatchObject({ flex: 1, minWidth: 0 });
    for (const name of [t.navigation.settings, t.reports.open, t.changeSalon]) {
      expect(button(name).style.flexShrink).toBe(1);
    }
  });
  it(`wraps the add action below the clients heading at 320px / 200% (${locale})`, () => {
    render(createElement(ClientsScreen, props));
    const title = fullText(t.clients.title);
    const add = button(t.clients.addShort);
    expect(add.row).toBe(title.path.at(-1)?.style);
    expect(add.row).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(add.control.maxWidth).toBe('100%');
    fullText(t.clients.search);
    // Exercise the real virtualized row renderer without waiting for a network read.
    render(renderRow!({ item: client }));
    expect(button(client.name).control.flexDirection).toBe('column');
    expect(fullText(client.email).path.at(-1)?.style.alignSelf).toBe('stretch');
  });
  it(`wraps period buttons and their labels at 320px / 200% (${locale})`, () => {
    render(createElement(ReportsScreen, { ...props, today: '2026-12-31' }));
    fullText(t.reports.title);
    for (const name of [
      t.reports.today,
      t.reports.month,
      t.reports.year,
      reportLabels[locale].period,
    ]) {
      const { row, control, style } = button(name);
      expect(row?.flexWrap).toBe('wrap');
      expect(control.maxWidth).toBe('100%');
      expect(style.maxWidth).toBe('100%');
    }
  });
  it(`stacks the stock count below the product and keeps save multiline at 320px / 200% (${locale})`, () => {
    const name = 'Regenerująca odżywka do włosów farbowanych 1000 ml';
    render(
      createElement(StocktakeCard, {
        ...props,
        products: [{ id: 'p', name, stockQuantity: 12345 } as Product],
        onRefresh: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    const productRow = fullText(name).path.at(-2);
    expect(productRow?.style).toMatchObject({
      flexDirection: 'column',
      alignItems: 'stretch',
    });
    const count = fields.find((field) => field.props.value === '12345');
    expect(count?.path.at(-2)).toBe(productRow);
    expect(count?.path.at(-1)?.style.width).toBe('100%');
    const input = StyleSheet.flatten(count!.props.style);
    expect(input?.height).toBeUndefined();
    expect(input?.maxHeight).toBeUndefined();
    expect(count!.props.allowFontScaling).not.toBe(false);
    fullText(t.products.stocktakeTitle);
    expect(button(t.products.stocktakeSave).control.maxWidth).toBe('100%');
  });
  it(`uses the compact settings heading and wrapping back action at 320px / 200% (${locale})`, () => {
    render(createElement(SalonScreen, { ...props, onRenamed: vi.fn() }));
    expect(fullText(t.navigation.settings).style.fontSize).toBe(18);
    const back = button(t.salon.back);
    expect(back.row?.flexWrap).toBe('wrap');
    expect(back.style.maxWidth).toBe('100%');
  });
}
