import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { DICTIONARIES } from '../src/i18n';
import { cashbackToSave, type CashbackForm } from '../src/loyalty';
import { loyaltyWords } from '../src/loyaltyWords';
import { LoyaltySpendSheet } from '../src/screens/LoyaltySpendSheet';

type Control = {
  accessibilityLabel: string;
  disabled?: boolean;
  'aria-checked'?: boolean;
  onPress: () => void | Promise<void>;
};
const controls = new Map<string, Control>();
function MockPressable(props: Control) {
  useLayoutEffect(() => {
    const label = props.accessibilityLabel;
    controls.set(label, props);
    return () => {
      controls.delete(label);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: { children: ReactNode }) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Modal: MockGroup,
  KeyboardAvoidingView: MockGroup,
  View: MockGroup,
  Text: () => null,
  Pressable: MockPressable,
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: MockGroup }));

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
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.pl;
const w = loyaltyWords.pl;
const form: CashbackForm = {
  enabled: true,
  cashback: '5',
  months: '12',
  minBalance: '0',
  spendCap: '0',
  spendServices: true,
  spendProducts: true,
  spendServiceIds: [],
  spendProductIds: [],
};
const props = {
  t,
  locale: 'pl' as const,
  form,
  startProducts: false,
  busy: false,
  error: '',
  services: [
    { id: 'cut', name: 'Cut' },
    { id: 'wash', name: 'Wash' },
  ],
  products: [
    { id: 'oil', name: 'Oil' },
    { id: 'gel', name: 'Gel' },
  ],
  close: jest.fn(),
};
type SheetProps = Parameters<typeof LoyaltySpendSheet>[0];
async function render(overrides: Partial<SheetProps> & Pick<SheetProps, 'save'>) {
  await act(async () => root.render(createElement(LoyaltySpendSheet, { ...props, ...overrides })));
}
async function press(label: string) {
  const control = controls.get(label);
  if (!control || control.disabled) throw new Error('Unavailable: ' + label);
  await act(async () => control.onPress());
}

it('keeps both edited lists through a failed double tap and retries once with a zero cap', async () => {
  let reject!: (error: Error) => void;
  const pending = new Promise<void>((_, fail) => {
    reject = fail;
  });
  const save = jest
    .fn<(values: CashbackForm) => Promise<void>>()
    .mockReturnValueOnce(pending)
    .mockResolvedValue(undefined);
  await render({ save });
  await press('Cut');
  await press(t.products.title + ' · 2');
  await press('Gel');
  const expected = { ...form, spendServiceIds: ['cut'], spendProductIds: ['gel'] };
  const submit = controls.get(w.save)!.onPress;
  const first = submit();
  await submit();
  expect(save.mock.calls).toEqual([[expected]]);
  await render({ save, busy: true });
  expect(controls.get('Gel')?.disabled).toBe(true);
  await press(t.loyalty.cancel);
  expect(props.close).not.toHaveBeenCalled();
  reject(new Error(t.error.network));
  await expect(first).rejects.toThrow(t.error.network);
  await render({ save, error: t.error.network });
  expect(controls.get('Gel')?.['aria-checked']).toBe(true);
  await press(t.services.title + ' · 1');
  expect(controls.get('Cut')?.['aria-checked']).toBe(true);
  await press(t.retry);
  expect(save.mock.calls).toEqual([[expected], [expected]]);
});

it.each(['-1', '101', '100'])(
  'preserves a %s%% cap for validation when changing product eligibility',
  async (spendCap) => {
    const save = jest.fn<SheetProps['save']>().mockResolvedValue(undefined);
    await render({ form: { ...form, spendCap }, startProducts: true, save });
    await press(w.allow);
    await press(w.save);
    expect(save).toHaveBeenCalledWith({ ...form, spendCap, spendProducts: false });
    expect(cashbackToSave(save.mock.calls[0]![0], 1)).toMatchObject(
      spendCap === '100'
        ? { body: { spendPercent: 100, spendProducts: false } }
        : { field: 'spendCap' },
    );
  },
);
