import { expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import { TeamHoursScreen } from '../src/screens/TeamHoursScreen';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { dragWords } from '../src/staffDrag';

jest.mock('react-native', () => ({
  StyleSheet: { create: (s: unknown) => s },
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
jest.mock('../src/FormScrollView', () => ({
  FormScrollView: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../src/formDrafts', () => ({ useFormDraft: () => [null] }));
jest.mock('../src/formFields', () => ({}));
jest.mock('../src/screens/ScheduleScreen', () => ({}));
jest.mock('../src/screens/StaffDragHandle', () => ({ StaffDragHandle: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  Heading: () => null,
  Pressable: (props: Row) => {
    mockRows.push(props);
    return null;
  },
}));
type Row = {
  accessibilityLabel: string;
  accessibilityActions: { name: string; label: string }[];
  onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => void;
};
const mockRows: Row[] = [];
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('offers named moves on the staff row without a drag in %s', (locale) => {
  const team = ['A', 'B', 'C'].map((id, sortOrder) => ({
    id,
    displayName: id,
    sortOrder,
    active: true,
  }));
  const reorderStaff = jest.fn(async () => team);
  const words = dragWords[locale];
  mockRows.length = 0;
  const state = jest.spyOn(React, 'useState').mockReturnValueOnce([team, jest.fn()]);
  try {
    renderToStaticMarkup(
      createElement(TeamHoursScreen, {
        api: { reorderStaff },
        t: DICTIONARIES[locale],
        locale,
        salon: { orgId: 'org', locationId: 'loc' },
        today: '2026-12-18',
        onBack: jest.fn(),
      } as unknown as React.ComponentProps<typeof TeamHoursScreen>),
    );
  } finally {
    state.mockRestore();
  }
  const up = { name: 'moveUp', label: words.up };
  const down = { name: 'moveDown', label: words.down };
  expect(mockRows.map((row) => [row.accessibilityLabel, row.accessibilityActions])).toEqual([
    ['A', [down]],
    ['B', [up, down]],
    ['C', [up]],
  ]);
  mockRows[1]!.onAccessibilityAction({ nativeEvent: { actionName: 'moveUp' } });
  expect(reorderStaff).toHaveBeenCalledWith('org', 'loc', ['B', 'A', 'C']);
});
