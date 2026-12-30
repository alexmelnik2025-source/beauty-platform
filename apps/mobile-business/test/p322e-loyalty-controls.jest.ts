import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { DICTIONARIES } from '../src/i18n';
import { LoyaltySpendSheet } from '../src/screens/LoyaltySpendSheet';

const mockActions = new Map<string, () => Promise<void>>();
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Modal: ({ children }: { children: ReactNode }) => children,
  Pressable: (props: {
    accessibilityLabel: string;
    onPress: () => Promise<void>;
    children: ReactNode;
  }) => {
    mockActions.set(props.accessibilityLabel, props.onPress);
    return props.children;
  },
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.ru;
const form = {
  enabled: true,
  cashback: '5',
  months: '12',
  minBalance: '0',
  spendCap: '0',
  spendServices: true,
  spendProducts: true,
  spendServiceIds: ['s'],
  spendProductIds: [],
};
function render(sheet: Partial<Parameters<typeof LoyaltySpendSheet>[0]>) {
  mockActions.clear();
  renderToStaticMarkup(
    createElement(LoyaltySpendSheet, {
      t,
      locale: 'ru',
      form,
      services: [{ id: 's', name: 'Cut' }],
      products: [],
      startProducts: false,
      close: jest.fn(),
      busy: false,
      error: '',
      save: async () => {},
      ...sheet,
    }),
  );
}
it('sends one save for two taps and permits a later retry with the same selection', async () => {
  const save = jest.fn(async () => {});
  render({ save, error: t.error.network });
  const press = mockActions.get(t.retry)!;
  await Promise.all([press(), press()]);
  expect(save).toHaveBeenCalledTimes(1);
  await press();
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith(form);
});
it('keeps usable product labels and counts when the catalogue is incomplete', () => {
  render({
    startProducts: true,
    products: [null, { id: 'p', name: 'Serum' }, { id: 'x' }] as unknown as {
      id: string;
      name: string;
    }[],
  });
  expect(mockActions.has('Serum')).toBe(true);
  expect(mockActions.has(t.products.title + ' · 1')).toBe(true);
  expect(mockActions.has(t.loyalty.editor.allow)).toBe(true);
});
