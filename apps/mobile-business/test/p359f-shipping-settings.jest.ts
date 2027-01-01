import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { ApiError, BusinessApi, type Location } from '../src/api';
import { ShippingSettingsCard } from '../src/screens/ShippingSettingsCard';
import { DICTIONARIES } from '../src/i18n';
import { ShopPolicyRows } from '../src/screens/ShopPolicyRows';
import { shopPolicyWords } from '../src/screens/shopPolicyWords';

// Keep the real buttons, fields and screen effects. Track only mounted native controls.
type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  value?: string | boolean;
  editable?: boolean;
  disabled?: boolean;
  onPress?: () => unknown;
  onChangeText?: (text: string) => void;
  onValueChange?: (value: boolean) => void;
};
const mockControls = new Set<Control>();
jest.mock('react-native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  function Native(props: Control) {
    React.useLayoutEffect(() => {
      mockControls.add(props);
      return () => {
        mockControls.delete(props);
      };
    }, [props]);
    return React.Children.toArray(props.children).filter(React.isValidElement);
  }
  const group = ({ children }: Control) => children;
  return {
    View: Native,
    Modal: group,
    KeyboardAvoidingView: group,
    Text: Native,
    Pressable: Native,
    Switch: Native,
    TextInput: Native,
    ActivityIndicator: () => null,
    StyleSheet: { create: (styles: object) => styles },
    Platform: { OS: 'android', select: () => ({}) },
    useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2 }),
  };
});
jest.mock('../src/FormScrollView', () => ({
  FocusedField: jest.requireActual<typeof import('react')>('react').createContext(null),
  FormScrollView: ({ children }: Control) => children,
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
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
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string) {
  const match = [...mockControls].find((c) => c.accessibilityLabel === label);
  if (!match) throw new Error('Missing control: ' + label);
  return match;
}

const t = DICTIONARIES.en;
const s = t.shipping;
const w = shopPolicyWords.en;
const price = s.price + ' (zł)';
const threshold = s.threshold + ' (zł)';
const salon = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Centre',
  city: 'Warsaw',
  role: 'owner',
  currency: 'PLN',
} as const;

function setup(
  component: typeof ShippingSettingsCard | typeof ShopPolicyRows,
  settings: Partial<Location> = {},
) {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const update = jest.spyOn(api, 'updateLocation').mockResolvedValue({ version: 8 } as Location);
  const onSaved = jest.fn<(location: Location) => void>();
  const onRefresh = jest.fn();
  function render(location: Location) {
    const props = {
      api,
      salon,
      location,
      canEdit: true,
      locale: 'en' as const,
      t,
      onSaved,
      onRefresh,
    };
    act(() =>
      root.render(
        component === ShippingSettingsCard
          ? h(ShippingSettingsCard, { ...props, initiallyOpen: true })
          : h(ShopPolicyRows, props),
      ),
    );
  }
  render({ id: 'loc', version: 7, ...settings } as Location);
  return { update, onSaved, onRefresh, render };
}

function change(label: string, value: string) {
  const field = control(label);
  expect(field.editable).not.toBe(false);
  act(() => field.onChangeText!(value));
}
function toggle(value: boolean) {
  const field = control(s.enable);
  expect(field.disabled).toBeFalsy();
  act(() => field.onValueChange!(value));
}
async function press(label: string, twice = false) {
  const button = control(label);
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    const first = button.onPress!();
    if (twice) await button.onPress!();
    await first;
  });
}
function absent(label: string) {
  expect([...mockControls].some((c) => c.accessibilityLabel === label)).toBe(false);
}

it('enables shipping from empty settings with a real zero price and no free threshold', async () => {
  const { update, onSaved } = setup(ShippingSettingsCard);
  expect(control(s.enable).value).toBe(false);
  absent(price);
  absent(s.save);
  toggle(true);
  expect(control(price).value).toBe('0');
  expect(control(threshold).value).toBe('');
  expect(control(s.note).value).toBe('');
  await press(s.save, true);
  const changes = {
    shopFulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 0,
    freeShippingFromGrosze: null,
    shippingNote: null,
  };
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith('org', 'loc', 7, changes);
  expect(onSaved).toHaveBeenCalledWith({ id: 'loc', version: 8, ...changes });
});

it('keeps fractional input after failed activation and retries only once with the switch still off', async () => {
  const { update, onSaved, render } = setup(ShippingSettingsCard);
  update.mockRejectedValueOnce(new ApiError(503, 'Unavailable'));
  toggle(true);
  change(price, '0,05');
  change(threshold, '20.50');
  change(s.note, '  Courier  ');
  await press(s.save);
  expect(onSaved).not.toHaveBeenCalled();
  expect(control(s.enable + '. ' + t.error.generic).value).toBe(false);
  expect(control(price).value).toBe('0,05');
  expect(control(threshold).value).toBe('20.50');
  expect(control(s.note).value).toBe('  Courier  ');
  await press(s.save + ' · ' + t.visit.yes, true);
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenNthCalledWith(2, 'org', 'loc', 7, {
    shopFulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 5,
    freeShippingFromGrosze: 2050,
    shippingNote: 'Courier',
  });
  expect(onSaved).toHaveBeenCalledTimes(1);
  render(onSaved.mock.calls[0]![0]);
  expect(control(s.enable).value).toBe(true);
  expect(control(threshold).value).toBe('20.50');
  expect(control(s.note).value).toBe('Courier');
});

it('disables delivery without validating or sending an invalid draft and preserves confirmed amounts', async () => {
  const { update, onSaved, render } = setup(ShippingSettingsCard, {
    shopFulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 1050,
    freeShippingFromGrosze: 5000,
  });
  change(price, '');
  change(threshold, '1,234');
  toggle(false);
  expect(control(price).editable).toBe(false);
  expect(control(threshold).editable).toBe(false);
  await press(s.save);
  expect(update).toHaveBeenCalledWith('org', 'loc', 7, { shopFulfillment: ['pickup_at_salon'] });
  expect(onSaved).toHaveBeenCalledWith({
    id: 'loc',
    version: 8,
    shopFulfillment: ['pickup_at_salon'],
    shippingPriceGrosze: 1050,
    freeShippingFromGrosze: 5000,
  });
  render(onSaved.mock.calls[0]![0]);
  absent(price);
  absent(s.save);
});

it('keeps a new stock warning through a conflict and retries against the refreshed policy', async () => {
  const { update, onSaved, onRefresh, render } = setup(ShopPolicyRows);
  expect(control(w.pause).value).toBe(false);
  expect(control([w.hold, w.missed, '14 days'].join(', ')).disabled).toBeFalsy();
  await press([w.warn, w.low, w.off].join(', '));
  const stock = w.low + ' (' + w.unit + ')';
  expect(control(stock).value).toBe('');
  change(stock, '0');
  update
    .mockRejectedValueOnce(new ApiError(409, 'Conflict'))
    .mockResolvedValueOnce({ version: 9 } as Location);
  await press(w.done, true);
  expect(update).toHaveBeenCalledTimes(1);
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();
  expect([...mockControls].map((c) => c.children).flat()).toContain(t.salon.changedMeanwhile);
  render({ id: 'loc', version: 8, shopReservationDays: 30 } as Location);
  expect(control(stock).value).toBe('0');
  await press(w.done, true);
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenNthCalledWith(2, 'org', 'loc', 8, { shopLowStockAt: 0 });
  expect(onSaved).toHaveBeenCalledWith({
    id: 'loc',
    version: 9,
    shopReservationDays: 30,
    shopLowStockAt: 0,
  });
  absent(stock);
});
