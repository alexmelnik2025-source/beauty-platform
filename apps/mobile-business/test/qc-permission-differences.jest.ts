import { expect, it, jest } from '@jest/globals';
import type { MemberList, PermissionCatalog, StaffCategoryList } from '../src/api';
import { permissionDifferences } from '../src/screens/permissionDifferences';

import { createElement, type ReactNode } from 'react';
import { pl } from '../src/locales/pl';
import { MemberSummary } from '../src/screens/PermissionsScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/BookingLinkScreen', () => ({}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('compares personal grants and denials against the selected category and catalog defaults', () => {
  const catalog: PermissionCatalog['permissions'] = [
    { key: 'viewClientNotes', default: false },
    { key: 'viewClientHistory', default: true },
    { key: 'viewOwnEarnings', default: false },
  ];
  const category: StaffCategoryList[number] = {
    id: 'senior',
    name: 'Senior',
    memberCount: 1,
    version: 1,
    permissions: { viewClientNotes: true },
  };
  const overrides = Object.freeze({
    viewClientNotes: true,
    viewClientHistory: false,
    viewReports: true,
  });
  expect(permissionDifferences(catalog, category, overrides)).toEqual([
    ['viewClientHistory', false],
    ['viewReports', true],
  ]);
  expect(permissionDifferences(catalog, null, overrides)).toEqual(Object.entries(overrides));
  expect(permissionDifferences(catalog, category, {})).toEqual([]);
});

it('shows a saved exception after a category change and keeps inheritance when the list closes', () => {
  const member = {
    membershipId: 'm',
    user: { name: 'Anna' },
    overrides: { viewClientNotes: true },
    permissions: {},
  } as MemberList[number];
  const catalog = {
    permissions: [
      { key: 'viewClientNotes', default: false },
      { key: 'viewClientHistory', default: true },
    ],
    sections: [],
  } as unknown as PermissionCatalog;
  const category = {
    name: 'Senior',
    permissions: { viewClientNotes: true },
  } as StaffCategoryList[number];
  const render = (chosen: typeof category | null, expanded: boolean) =>
    renderToStaticMarkup(
      createElement(MemberSummary, {
        member,
        category: chosen,
        catalog,
        expanded,
        onExpand: jest.fn(),
        t: pl,
        disabled: false,
      }),
    );
  expect(render(category, false)).not.toContain(pl.rights.exceptions);
  const closed = render(null, false);
  expect(closed).toContain(pl.rights.names.viewClientNotes);
  expect(closed).not.toContain(pl.rights.names.viewClientHistory);
  expect(render(null, true)).toContain(pl.rights.names.viewClientHistory + ' — ' + pl.rights.allow);
  expect(render(null, false)).toEqual(closed);
});
