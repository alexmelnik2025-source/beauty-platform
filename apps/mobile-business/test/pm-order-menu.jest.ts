import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { pl } from '../src/locales/pl';
import { OrderRowMenu } from '../src/screens/ShippingOrderRow';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('starts with an accessible closed menu and keeps cancellation and order details hidden', () => {
  const html = renderToStaticMarkup(
    createElement(
      OrderRowMenu,
      {
        t: pl,
        disabled: false,
        label: pl.businessMenu.orders.cancel,
        onCancel: jest.fn(),
      },
      '15:30',
    ),
  );
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain('aria-label="' + pl.navigation.more + '"');
  expect(html).toContain('⋯');
  expect(html).not.toContain(pl.businessMenu.orders.cancel);
  expect(html).not.toContain('15:30');
});
