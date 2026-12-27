import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import { StyleSheet, Text, type TextProps } from 'react-native';
import { BusinessApi, type Location } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { pl } from '../src/locales/pl';
import { BusinessMenu } from '../src/screens/BusinessMenu';
import { salonSelectionKey } from '../src/screens/SalonsScreen';
import { menuLocationCache, SetupCard } from '../src/screens/SetupCard';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/tabPage', () => ({ useTabPage: () => false }));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner' as const,
  currency: 'PLN',
  city: 'Łódź',
  orgName: 'Studio',
  locationName: 'Studio',
};
const api = new BusinessApi('', { get: async () => null, set: async () => {} });

afterEach(() => {
  jest.restoreAllMocks();
  menuLocationCache.clear(salon);
});

it('reserves layout space for the bell count as text grows beyond the icon width', () => {
  const menu = BusinessMenu({
    t: pl,
    locale: 'pl',
    onLocale: jest.fn(),
    api,
    salon,
    salonName: salon.locationName,
    access: businessMenuAccess('owner'),
    hasProfile: false,
    canChangeSalon: false,
    unread: 125,
    open: jest.fn(),
    onSignOut: jest.fn(),
  });
  const html = render(menu);
  expect(html).toContain('aria-label="' + pl.notifications.open + ' (99+)"');
  function texts(node: ReactNode): TextProps[] {
    return React.Children.toArray(node).flatMap((child) => {
      if (!React.isValidElement<TextProps>(child)) return [];
      return child.type === Text ? [child.props] : texts(child.props.children);
    });
  }
  const count = texts(menu).find((p) => p.children === '99+');
  expect(count).toBeDefined();
  expect(StyleSheet.flatten(count!.style)?.position).not.toBe('absolute');
});

it('ignores a late location from a failed setup read when the menu has newer data', async () => {
  let finish!: (location: Location) => void;
  const late = new Promise<Location>((resolve) => {
    finish = resolve;
  });
  jest.spyOn(api, 'location').mockReturnValue(late);
  jest.spyOn(api, 'services').mockRejectedValue(new TypeError('offline'));
  jest.spyOn(api, 'staff').mockResolvedValue([]);
  const effect = jest.spyOn(React, 'useEffect');
  render(createElement(SetupCard, { api, salon, t: pl, onOpen: jest.fn() }));
  const cleanup = effect.mock.calls[0]![0]();
  await new Promise((resolve) => setImmediate(resolve));
  const key = salonSelectionKey(salon);
  const fresh = { name: 'Updated' } as Location;
  menuLocationCache.set(salon, fresh, key);
  finish({ name: 'Old' } as Location);
  await late;
  cleanup?.();
  expect(menuLocationCache.peek(salon, key)).toBe(fresh);
});
