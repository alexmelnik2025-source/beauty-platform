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

it.each(Object.entries(DICTIONARIES))(
  'labels the read-only disclosure with an empty catalog in %s',
  (_locale, t) => {
    const html = renderToStaticMarkup(
      createElement(MemberSummary, {
        member: {
          membershipId: 'jan',
          user: { name: 'Jan' },
          staffCategoryId: null,
          overrides: {},
          permissions: {},
        } as MemberList[number],
        catalog: { permissions: [], sections: [] } as unknown as PermissionCatalog,
        category: null,
        expanded: true,
        onExpand: jest.fn(),
        t,
        disabled: false,
      }),
    );
    expect(html).toContain(`aria-label="${t.rights.allPermissions}: Jan"`);
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain(t.rights.exceptions + ':');
    expect(html).not.toContain(t.rights.change + ': Jan');
  },
);
