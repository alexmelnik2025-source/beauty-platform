import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { LoyaltyDisclosure } from '../src/screens/LoyaltyDisclosure';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('exposes a collapsed control without rendering the tier details on first open', () => {
  const html = renderToStaticMarkup(
    createElement(LoyaltyDisclosure, { label: 'Poziomy klientów', children: 'Gold' }),
  );
  expect(html).toContain('Poziomy klientów');
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain('Gold');
});
