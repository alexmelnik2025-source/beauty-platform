import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { LoyaltyScreen } from '../src/screens/LoyaltyScreen';
import { loyaltyInfo } from '../src/locales/loyaltyInfo';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

it.each(LOCALES)(
  'keeps loyalty help collapsed and empty history hidden while loading in %s',
  (locale) => {
    const { renderToStaticMarkup } = jest.requireActual<{
      renderToStaticMarkup(node: ReactNode): string;
    }>('react-dom/server');
    const t = DICTIONARIES[locale];
    const html = renderToStaticMarkup(
      createElement(LoyaltyScreen, {
        api: new BusinessApi('', { get: async () => null, set: async () => {} }),
        salon: {
          orgId: 'org',
          locationId: 'loc',
          role: 'owner',
          currency: 'PLN',
          city: '',
          locationName: 'Salon',
          orgName: 'Org',
        },
        locale,
        t,
        timeZone: 'Europe/Warsaw',
        onBack: jest.fn(),
      }),
    );
    expect(html).toContain('aria-label="' + loyaltyInfo[locale] + '"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain(t.loyalty.tiersHint);
    expect(html).not.toContain(t.loyalty.history);
    expect(html).not.toContain(t.loyalty.noHistory);
  },
);
