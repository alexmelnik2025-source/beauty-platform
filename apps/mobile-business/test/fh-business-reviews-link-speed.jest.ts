import { expect, it, jest } from '@jest/globals';
import { createElement, useEffect, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { BookingLinkScreen } from '../src/screens/BookingLinkScreen';
import { ReviewsScreen } from '../src/screens/ReviewsScreen';

jest.mock('react', () => ({ ...jest.requireActual<object>('react'), useEffect: jest.fn() }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

// Run mount effects after the first render, before any user interaction.
function mount(node: ReactNode) {
  const effects = jest.mocked(useEffect).mockClear();
  renderToStaticMarkup(node);
  const cleanup = effects.mock.calls.map(([effect]) => effect());
  for (const close of cleanup) close?.();
}

it('opens reviews and the short link without fetching collapsed controls', () => {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const props = {
    api,
    t: pl,
    onBack: jest.fn(),
    salon: {
      orgId: 'org',
      locationId: 'loc',
      role: 'owner' as const,
      city: '',
      currency: 'PLN',
      orgName: 'Org',
      locationName: 'Salon',
    },
  };
  const reviews = jest.spyOn(api, 'reviews').mockImplementation(() => new Promise(() => {}));
  const settings = jest
    .spyOn(api, 'reviewSettings')
    .mockImplementation(() => new Promise(() => {}));
  const location = jest.spyOn(api, 'location').mockImplementation(() => new Promise(() => {}));
  const staff = jest.spyOn(api, 'staff').mockImplementation(() => new Promise(() => {}));
  mount(createElement(ReviewsScreen, { ...props, locale: 'pl', timeZone: 'Europe/Warsaw' }));
  mount(createElement(BookingLinkScreen, props));
  expect(reviews).toHaveBeenCalledTimes(1);
  expect(location).toHaveBeenCalledTimes(1);
  expect(settings).not.toHaveBeenCalled();
  expect(staff).not.toHaveBeenCalled();
});
