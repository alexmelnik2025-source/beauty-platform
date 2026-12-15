import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VouchersScreen } from '../src/screens/VouchersScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/VisitVoucherSection', () => ({}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'opens on the code field in %s for every salon role',
  (locale) => {
    const t = DICTIONARIES[locale];
    const v = t.vouchers;
    for (const role of ['owner', 'manager', 'staff'] as const) {
      const html = renderToStaticMarkup(
        createElement(VouchersScreen, {
          api: new BusinessApi('', { get: async () => null, set: async () => {} }),
          locale,
          t,
          onBack: jest.fn(),
          salon: {
            orgId: 'org',
            orgName: 'Org',
            locationId: 'salon',
            locationName: 'Salon',
            city: '',
            currency: 'PLN',
            role,
          },
        }),
      );
      expect(html).toContain(`aria-label="${v.code}"`);
      expect(html).not.toContain(`aria-label="${v.amount}"`);
      expect(html).not.toContain(v.hint);
      const saleButton = `aria-label="${v.newTitle}"`;
      expect(html.includes(saleButton)).toBe(role !== 'staff');
      if (role !== 'staff')
        expect(html.indexOf(saleButton)).toBeGreaterThan(html.indexOf(`aria-label="${v.check}"`));
    }
  },
);
