import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { ReviewsScreen } from '../src/screens/ReviewsScreen';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
}));
jest.mock('../src/screens/HistoryScreen', () => ({
  SalonReadCache: class {},
  useScreenLifetime: () => ({ current: null }),
}));

it.each(LOCALES)('starts with collapsed review help and options in %s', (locale) => {
  const { renderToStaticMarkup } = jest.requireActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  const t = DICTIONARIES[locale];
  const html = renderToStaticMarkup(
    createElement(ReviewsScreen, {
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
  expect(html).toContain('aria-label="' + t.reviews.info + '"');
  expect(html).toContain('aria-label="' + t.reviews.options + '"');
  expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
  expect(html).not.toContain(t.reviews.settingsHint);
});
