import { createElement, type ReactNode } from 'react';
import { Linking } from 'react-native';
import { expect, it, vi } from 'vitest';
import { pl } from '../src/locales/pl';
import { TrackingAction } from '../src/screens/ShippingOrders';
import { Button } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return { ...ui, Button: vi.fn(ui.Button) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('opens one carrier link per attempt and releases the lock after a rejection', async () => {
  const url = 'https://inpost.pl/sledzenie-przesylek?number=123';
  const open = vi
    .spyOn(Linking, 'openURL')
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue(undefined);
  renderToStaticMarkup(createElement(TrackingAction, { url, number: '123', t: pl }));
  const action = vi.mocked(Button).mock.calls[0]![0];
  expect(action.a11yLabel).toContain('123');
  await Promise.all([action.onPress(), action.onPress()]);
  expect(open.mock.calls).toEqual([[url]]);
  await action.onPress();
  expect(open.mock.calls).toEqual([[url], [url]]);
});
