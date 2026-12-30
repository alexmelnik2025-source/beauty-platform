import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { DICTIONARIES } from '../src/i18n';
import { CounterSaleScreen } from '../src/screens/CounterSaleScreen';
import { counterSaleWords } from '../src/screens/counterSaleWords';

type Control = { label: string; onPress: () => void; busy?: boolean; disabled?: boolean };
const buttons = new Map<string, Control>();
function button(props: Control) {
  useLayoutEffect(() => {
    buttons.set(props.label, props);
    return () => {
      buttons.delete(props.label);
    };
  }, [props]);
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  Text: () => null,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Heading: () => null,
  Button: button,
  Pressable: () => null,
}));
vi.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: ({ action, children }: { action: ReactNode; children: ReactNode }) =>
    createElement(React.Fragment, null, children, action),
}));
vi.mock('../src/screens/CounterProductList', () => ({
  saleStyles: {},
  CounterProductList: () => null,
}));
vi.mock('../src/screens/ProductSalesSection', () => ({}));
vi.mock('../src/screens/VisitCards', () => ({}));
vi.mock('../src/screens/HistoryScreen', () => ({
  withNetworkTimeout: (request: Promise<unknown>) => request,
}));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
});
const t = DICTIONARIES.en;
it('keeps a reopened counter sale locked until its retry settles', async () => {
  const w = counterSaleWords.en;
  const store = createDraftStore();
  const body = {
    paymentMethod: 'blik',
    items: [{ productId: 'wax', quantity: 1, unitPriceGrosze: 1000, available: 2 }],
  };
  store.set('counterSale.unconfirmed', null, { body, key: 'original' });
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'counterProducts').mockResolvedValue([]);
  let fail!: () => void;
  const sell = vi.spyOn(api, 'sellOverCounter').mockImplementation(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error('offline'));
      }),
  );
  await act(async () =>
    root.render(
      createElement(FormDrafts, {
        store,
        children: createElement(CounterSaleScreen, {
          api,
          t,
          locale: 'en',
          salon: {
            orgId: 'org',
            locationId: 'loc',
            role: 'staff',
            currency: 'PLN',
            city: '',
            locationName: 'Salon',
            orgName: 'Org',
          },
          timeZone: 'Europe/Warsaw',
          mayFindClients: false,
          onBack: vi.fn(),
        }),
      }),
    ),
  );
  await act(async () => {
    buttons.get(w.repeat)!.onPress();
  });
  expect(sell).toHaveBeenCalledWith('org', 'loc', body, 'original');
  expect(buttons.get(w.repeat)?.busy).toBe(true);
  expect(buttons.get(w.discard)?.disabled).toBe(true);
  await act(async () => fail());
  expect(buttons.get(w.repeat)?.busy).toBe(false);
  expect(buttons.get(w.discard)?.disabled).toBe(false);
});
