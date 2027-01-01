import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type Location, type ServiceList } from '../src/api';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { MyShopScreen } from '../src/screens/MyShopScreen';
import { SetupCard } from '../src/screens/SetupCard';
import { simpleShopWords } from '../src/screens/simpleShopWords';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  role?: string;
  onPress?: () => void | Promise<void>;
  disabled?: boolean;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
};
const mounted = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.children;
}
function mockText(props: Control) {
  mockControl(props);
  return null;
}

// Render the real list header, settings, buttons and setup steps without native views.
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: mockControl,
  Pressable: mockControl,
  Text: mockText,
  Switch: mockControl,
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: mockControl }));
jest.mock('../src/screens/orderReads', () => ({ useOrderCount: () => 0 }));
jest.mock('../src/screens/ShopPolicyRows', () => ({ ShopPolicyRows: () => null }));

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
  jest.restoreAllMocks();
});

function fixture() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    orgName: 'Org',
    locationName: 'Salon',
    city: '',
    role: 'manager' as const,
    currency: 'PLN',
  };
  return { api, salon, t };
}
const find = (label: string) => [...mounted].find((c) => c.accessibilityLabel === label);
const message = (text: string) => [...mounted].find((c) => c.children === text);
async function press(label: string) {
  const control = find(label);
  if (!control?.onPress || control.disabled) throw new Error('Unavailable: ' + label);
  await act(async () => {
    await control.onPress!();
  });
}
function expectScalable(text: string) {
  const node = message(text);
  expect(node).toBeDefined();
  expect(node?.allowFontScaling).not.toBe(false);
  expect(node?.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
  expect(node?.numberOfLines ?? 0).toBe(0);
}

it.each([
  { location: { id: 'loc' }, editable: false },
  { location: { id: 'loc', version: 1, shopFulfillment: ['pickup_at_salon'] }, editable: true },
])(
  'recovers an empty catalogue and opens delivery settings with editable=$editable at 200%',
  async ({ location, editable }) => {
    const props = fixture();
    const products = jest
      .spyOn(props.api, 'products')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ products: [], reserved: [], sold30Days: [] });
    jest.spyOn(props.api, 'location').mockResolvedValue(location as Location);
    await act(async () =>
      root.render(
        createElement(MyShopScreen, {
          ...props,
          locale: 'pl',
          canEdit: true,
          mayFindClients: false,
          timeZone: 'Europe/Warsaw',
          onBack: jest.fn(),
        }),
      ),
    );
    expect(message(t.error.network)?.role).toBe('alert');
    expect(message(t.products.empty)).toBeUndefined();
    expect(message(t.loading)).toBeUndefined();
    await press(t.retry);
    expect(products).toHaveBeenCalledTimes(2);
    expect(find(t.retry)).toBeUndefined();
    expect(message(t.error.network)).toBeUndefined();
    expect(message(t.products.empty)?.role).toBe('status');
    expectScalable(t.products.empty);
    await press(simpleShopWords.pl.settings);
    await press(t.shipping.title);
    expect(find(t.shipping.enable)).toMatchObject({ value: false, disabled: !editable });
    await press(t.shop.back);
    expect(products).toHaveBeenCalledTimes(3);
    expect(message(t.products.empty)?.role).toBe('status');
    expect(find(t.products.add)?.onPress).toBeDefined();
  },
);

it('refreshes partial setup after opening a missing step and retrying a failed return', async () => {
  const props = fixture();
  const { api } = props;
  const onOpen = jest.fn();
  const show = () => act(async () => root.render(createElement(SetupCard, { ...props, onOpen })));
  const s = t.setup;
  const more = t.navigation.more + ': ' + s.title;
  const legal = s.go + ': ' + s.steps.legal + ' — ' + s.todoLabel;
  jest.spyOn(api, 'services').mockResolvedValue([{ id: 'cut', active: true }] as ServiceList);
  jest.spyOn(api, 'staff').mockResolvedValue([]);
  const location = jest
    .spyOn(api, 'location')
    .mockResolvedValueOnce({ legalReady: false } as Location)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ legalReady: true } as Location);
  await show();
  expectScalable(fill(s.lead, { n: '4' }));
  await press(more);
  await press(legal);
  expect(onOpen).toHaveBeenCalledWith('legal');
  await act(async () => root.render(null));
  await show();
  expect(message(t.error.network)?.role).toBe('alert');
  expect(find(more)).toBeUndefined();
  await press(t.day.refresh + ': ' + s.title);
  expect(location).toHaveBeenCalledTimes(3);
  expectScalable(fill(s.lead, { n: '3' }));
  expect(find(legal)).toBeUndefined();
  await press(more);
  expect(find(legal)).toBeUndefined();
  expect(find('4. ' + s.steps.legal + ' — ' + s.doneLabel)).toMatchObject({
    role: 'checkbox',
    'aria-checked': true,
    'aria-disabled': true,
  });
  expect(find(s.go + ': ' + s.steps.team + ' — ' + s.todoLabel)?.onPress).toBeDefined();
});
