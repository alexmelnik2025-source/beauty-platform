import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { MemberList, PermissionCatalog } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MemberSummary } from '../src/screens/PermissionsScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/BookingLinkScreen', () => ({}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(Object.entries(DICTIONARIES))('localizes sections and unfamiliar rights in %s', (_, t) => {
  const html = renderToStaticMarkup(
    createElement(MemberSummary, {
      member: {
        membershipId: 'anna',
        user: { name: 'Anna' },
        overrides: { frontDesk: true },
        permissions: { frontDesk: true, manageSettings: false, futureRight: true },
      } as unknown as MemberList[number],
      catalog: {
        permissions: [],
        sections: ['frontDesk', 'manageSettings', 'futureRight'],
      } as unknown as PermissionCatalog,
      category: null,
      expanded: true,
      onExpand: jest.fn(),
      t,
      disabled: false,
    }),
  );
  expect(html).toContain(t.rights.exceptions + ': ' + t.rights.frontDesk + ' — ' + t.rights.allow);
  expect(html).toContain(t.navigation.settings + ' — ' + t.rights.deny);
  expect(html).toContain(t.rights.otherPermission + ' — ' + t.rights.allow);
  expect(html).not.toMatch(/frontDesk|manageSettings|futureRight/);
});
