import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { pl as t } from '../src/locales/pl';
import { ServiceCard } from '../src/screens/ServiceCard';
import { SalonAction } from '../src/screens/SalonAction';
import { SalonTabs } from '../src/screens/SalonTabs';
import { SalonTierRow } from '../src/screens/SalonTierRow';
import { TierBadge } from '../src/TierBadge';
import { tabs } from '../src/screens/salonSections';

const mockButtons: {
  children: ReactNode;
  accessibilityLabel: string;
  'aria-selected'?: boolean;
  style: unknown;
}[] = [];
const mockTexts: { children: ReactNode; numberOfLines?: number }[] = [];
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: (typeof mockButtons)[number]) => {
    mockButtons.push(props);
    return props.children;
  },
}));
jest.mock('../src/SalonPhotos', () => ({ PhotoThumbnail: () => null }));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (s: unknown) => s },
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: (props: (typeof mockTexts)[number]) => {
    mockTexts.push(props);
    return props.children;
  },
}));
afterEach(() => {
  mockButtons.length = 0;
  mockTexts.length = 0;
  jest.restoreAllMocks();
});
const name = 'Bardzo długa nazwa '.repeat(8).trim();
const props = { t, locale: 'pl', currency: 'PLN', onPress: jest.fn() } as const;
function card(data: unknown) {
  return render(
    h(ServiceCard, {
      ...props,
      selected: true,
      service: data as ComponentProps<typeof ServiceCard>['service'],
    }),
  ).replace(/\s/g, ' ');
}
it('uses the base price and duration without ranges, including free services', () => {
  expect(card({ id: 'a', name, priceGrosze: 0, durationMinutes: 30 })).toContain(
    'od 0 zł · 30 min',
  );
  expect(mockButtons[0]?.style).toContainEqual({ flexDirection: 'column', alignItems: 'stretch' });
  expect(mockButtons[0]?.accessibilityLabel).toContain(name);
});
it('keeps only available details in the visible and spoken text', () => {
  expect(card({ id: 'a', name, priceFromGrosze: 1200 })).not.toMatch(/NaN|undefined| · /);
  expect(mockButtons[0]?.accessibilityLabel.replace(/\s/g, ' ')).toBe(name + ', od 12 zł');
});
it.each([null, { id: 'a', name: '  ' }, { name }])('skips an unidentifiable service %j', (data) => {
  expect(card(data)).toBe('');
});
it.each(tabs)('announces only %s as selected with wrapped labels', (active) => {
  jest.spyOn(React, 'useState').mockImplementationOnce(() => [288, jest.fn()]);
  const labels = { services: name, shop: 'Shop', team: 'Team', reviews: 'Reviews', about: 'About' };
  render(h(SalonTabs, { active, labels, onSelect: jest.fn(), onLayout: jest.fn() }));
  expect(mockButtons.filter((b) => b['aria-selected']).map((b) => b.accessibilityLabel)).toEqual([
    labels[active],
  ]);
  expect(mockButtons[0]?.style).toContainEqual(expect.objectContaining({ width: 144 }));
  expect(mockTexts[0]?.numberOfLines).toBeUndefined();
});
it('keeps the full action and tier names at double font size', () => {
  const tier = { current: { name }, next: null } as ComponentProps<typeof TierBadge>['tier'];
  expect(
    render(h(SalonAction, { icon: 'gift', title: name, hint: 'Gift', onPress: jest.fn() })),
  ).toContain(name);
  expect(render(h(TierBadge, { tier, t }))).toContain(name);
  expect(mockTexts.every((text) => text.numberOfLines === undefined)).toBe(true);
});
it.each([{ current: { name: 42 } }, { current: { name }, next: {} }])(
  'ignores malformed loyalty data %j',
  (tier) => {
    jest
      .spyOn(React, 'useState')
      .mockImplementationOnce(() => [{ enabled: true, bookingSlug: 'a', tier }, jest.fn()]);
    expect(
      render(
        h(SalonTierRow, {
          ...props,
          slug: 'a',
          api: {} as ComponentProps<typeof SalonTierRow>['api'],
        }),
      ),
    ).toBe('');
  },
);
