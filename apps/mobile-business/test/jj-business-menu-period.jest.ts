import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React, { Children, isValidElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { periodDate } from '../src/reportCalendar';
import { DICTIONARIES } from '../src/i18n';
import { lookWords } from '../src/locales/lookWords';
import { MenuBookingLink } from '../src/screens/BookingLinkScreen';
import { BusinessMenu, type MenuDestination } from '../src/screens/BusinessMenu';
import { ReportPeriodForm } from '../src/screens/ReportPeriodForm';
import { reportPeriodWords } from '../src/screens/reportPeriodWords';
import { Button, Pressable } from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/tabPage', () => ({ useTabPage: () => true }));
jest.mock('../src/screens/BookingLinkScreen', () => ({ MenuBookingLink: () => null }));

afterEach(() => {
  jest.restoreAllMocks();
});

function controls<P>(node: ReactNode, type: React.JSXElementConstructor<P>) {
  return Children.toArray(node).flatMap(function visit(child): P[] {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    if (child.type === type) return [child.props as P];
    return Children.toArray(child.props.children).flatMap(visit);
  });
}

describe.each(['pl', 'en', 'uk', 'ru'] as const)('business screens (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const management: Row[] = [
    'team',
    'services',
    'guard',
    'look',
    'settings',
    'messages',
    'waitlist',
    'reviews',
    'happy',
    'vouchers',
    'loyalty',
    'reports',
    'orders',
  ];
  const labels = {
    team: t.businessMenu.teamAndHours,
    schedule: t.schedule.open,
    shop: t.shop.open,
    services: t.services.open,
    guard: t.guard.open,
    history: t.history.open,
    brand: lookWords[locale].brand,
    look: lookWords[locale].look,
    settings: t.navigation.settings,
    messages: t.messages.open,
    waitlist: t.waitlist.title,
    myClients: t.mySpace.myClients,
    myWaitlist: t.mySpace.myWaitlist,
    myLink: t.mySpace.myLink,
    reviews: t.reviews.open,
    happy: t.happyHours.open,
    vouchers: t.vouchers.open,
    loyalty: t.loyalty.open,
    reports: t.reports.open,
    orders: t.businessMenu.orders.title,
    profile: t.profile.open,
    changeSalon: t.changeSalon,
  };
  type Row = keyof typeof labels;
  const own: Row[] = ['myClients', 'myWaitlist', 'myLink'];
  type Scenario = {
    role: 'owner' | 'manager' | 'staff';
    permissions?: Parameters<typeof businessMenuAccess>[1];
    profile: boolean;
    switchSalon: boolean;
    rows: Row[];
  };
  const scenarios: Scenario[] = [
    {
      role: 'owner',
      profile: true,
      switchSalon: true,
      rows: [...management, 'history', 'brand', 'profile', 'changeSalon'],
    },
    { role: 'manager', profile: false, switchSalon: false, rows: management },
    {
      role: 'staff',
      profile: true,
      switchSalon: false,
      rows: ['schedule', ...own, 'reviews', 'vouchers', 'shop', 'look', 'profile'],
    },
    {
      role: 'staff',
      profile: false,
      switchSalon: true,
      permissions: { viewOwnEarnings: true },
      rows: ['reviews', 'vouchers', 'reports', 'look', 'changeSalon'],
    },
    {
      role: 'staff',
      profile: true,
      switchSalon: true,
      permissions: { frontDesk: true, manageServices: true },
      rows: [...own, 'reviews', 'vouchers', 'shop', 'services', 'look', 'profile', 'changeSalon'],
    },
  ];
  it.each(scenarios)(
    'opens only permitted destinations for $role (#$#)',
    ({ role, profile, switchSalon, permissions, rows }) => {
      const open = jest.fn<(id: MenuDestination) => void>();
      const onSignOut = jest.fn<() => void>();
      const unread = role === 'owner' ? 101 : 0;
      const menu = BusinessMenu({
        t,
        locale,
        onLocale: jest.fn(),
        api: new BusinessApi('', { get: async () => null, set: async () => {} }),
        salon: {
          orgId: 'org',
          locationId: 'loc',
          role,
          orgName: 'Org',
          locationName: 'Salon',
          city: 'Warsaw',
          currency: 'PLN',
        },
        salonName: 'Salon',
        access: businessMenuAccess(role, permissions),
        hasProfile: profile,
        canChangeSalon: switchSalon,
        unread,
        open,
        onSignOut,
      });
      const buttons = controls(menu, Pressable);
      const bell = unread ? t.notifications.open + ' (99+)' : t.notifications.open;
      expect(buttons.map((b) => b.accessibilityLabel).sort()).toEqual(
        [bell, ...rows.map((id) => labels[id])].sort(),
      );
      for (const button of buttons) {
        expect(button.accessibilityRole).toBe('button');
        expect(button.accessibilityLabel).toMatch(/\S/);
        const destination =
          button.accessibilityLabel === bell
            ? 'bell'
            : rows.find((id) => labels[id] === button.accessibilityLabel);
        open.mockClear();
        button.onPress!({} as Parameters<NonNullable<typeof button.onPress>>[0]);
        expect(open.mock.calls).toEqual([[destination]]);
      }
      const links = controls(menu, MenuBookingLink);
      expect(links).toHaveLength(role === 'staff' ? 0 : 1);
      if (links.length) {
        links[0]!.onOpen();
        expect(open).toHaveBeenLastCalledWith('link');
      }
      controls(menu, Button)
        .find((b) => b.label === t.signOut)!
        .onPress();
      expect(onSignOut).toHaveBeenCalledTimes(1);
    },
  );

  it('shows both days of the period as ordinary dates, each opening the calendar', () => {
    const onPress = jest.fn();
    const labels = (from: string, to: string | null, today = '2027-01-01') => {
      const form = ReportPeriodForm({ range: { from, to }, today, locale, t, onPress });
      return controls(form, Pressable);
    };
    const day = (date: string) => periodDate(date, null, date, locale);
    const boxes = labels('2026-12-07', '2026-12-20', '2026-12-31');
    expect(boxes.map((b) => b.accessibilityLabel)).toEqual([
      `${t.schedule.from}: ${day('2026-12-07')}`,
      `${t.schedule.to}: ${day('2026-12-20')}`,
    ]);
    expect(boxes[0]!.accessibilityLabel).not.toMatch(/2026|-/);
    for (const box of boxes) box.onPress!({} as Parameters<NonNullable<typeof box.onPress>>[0]);
    expect(onPress.mock.calls).toEqual([['from'], ['to']]);
    // Another year is written out; so are both when the period crosses New Year.
    expect(labels('2026-12-07', '2026-12-20')[0]!.accessibilityLabel).toMatch(/ 2026$/);
    expect(labels('2026-12-07', '2027-01-01')[1]!.accessibilityLabel).toMatch(/ 2027$/);
    expect(labels('2026-12-07', null)[1]!.accessibilityLabel).toBe(
      `${t.schedule.to}: ${reportPeriodWords[locale].choose}`,
    );
  });
});
