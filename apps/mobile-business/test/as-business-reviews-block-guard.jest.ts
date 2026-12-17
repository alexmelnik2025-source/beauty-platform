import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { BlockScreen } from '../src/screens/BlockScreen';
import { ReviewsScreen } from '../src/screens/ReviewsScreen';
import { GuardScreen } from '../src/screens/GuardScreen';
import { reviewSummary } from '../src/reviews';
import { actionLine, GUARD_ACTIONS } from '../src/guard';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('labels and role-specific controls in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const props = {
    api: new BusinessApi('', { get: async () => null, set: async () => {} }),
    salon: {
      orgId: 'org',
      orgName: 'Studio',
      locationId: 'loc',
      locationName: 'Studio',
      role: 'owner' as const,
      city: 'Warszawa',
      currency: 'PLN',
    },
    locale,
    t,
    timeZone: 'Europe/Warsaw',
    onBack: () => {},
  };
  const block = {
    ...props,
    date: '2027-01-04',
    today: '2027-01-03',
    targets: [{ staffId: 'anna', name: 'Anna' }],
    onSaved: () => {},
  };
  const html = render(createElement(BlockScreen, block));
  expect(html).toContain('aria-label="' + t.blocks.reason + '"');
  expect(html).toContain('aria-required="true"');
  expect(html).toContain(t.blocks.who + ' · Anna');
  expect(html).not.toContain(t.blocks.wholeSalon);
  const owner = render(createElement(ReviewsScreen, props));
  const staff = render(
    createElement(ReviewsScreen, { ...props, salon: { ...props.salon, role: 'staff' } }),
  );
  expect(owner).toContain(t.reviews.options);
  expect(staff).not.toContain(t.reviews.options);
  expect(reviewSummary({ count: 0, average: null }, t, locale)).toBe(t.reviews.none);
  expect(render(createElement(GuardScreen, props))).toContain(t.guard.title);
  for (const action of GUARD_ACTIONS)
    expect(actionLine(action, t)).toContain(t.guard.actions[action]);
  expect(t.blocks.noResults.trim()).not.toBe('');
});
