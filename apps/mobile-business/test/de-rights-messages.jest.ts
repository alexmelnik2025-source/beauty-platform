import { expect, it } from '@jest/globals';
import { categoryMatches, applyExceptionDraft } from '../src/rights';
import { submittedFieldsMatch } from '../src/messages';
import type { PermissionCatalog, StaffCategoryList } from '../src/api';

const catalog: PermissionCatalog['permissions'] = [
  { key: 'viewClientContacts', default: false },
  { key: 'viewClientNotes', default: false },
];

it('checks the category name and each grant, including a default omitted by the server', () => {
  const category = {
    id: 'c',
    name: 'Senior',
    memberCount: 0,
    version: 2,
    permissions: { viewClientNotes: true },
  } as StaffCategoryList[number];
  const grants = { viewClientNotes: true, viewClientContacts: false };
  expect(categoryMatches(category, 'Senior', grants, catalog)).toBe(true);
  expect(categoryMatches(category, 'Junior', grants, catalog)).toBe(false);
  expect(
    categoryMatches(category, 'Senior', { ...grants, viewClientContacts: true }, catalog),
  ).toBe(false);
});

it('removes an exception without reverting another editor’s new grant', () => {
  expect(
    applyExceptionDraft({ viewClientContacts: true, viewClientNotes: true }, catalog, {
      viewClientContacts: 'category',
    }),
  ).toEqual({ viewClientNotes: true });
});

it('compares only submitted settings, including disabled switches and cleared templates', () => {
  const current = {
    version: 3,
    rebookReminderText: null as string | null,
    reminderHoursBefore: 0,
    lowStock: false,
  };
  expect(submittedFieldsMatch(current, { rebookReminderText: null, reminderHoursBefore: 0 })).toBe(
    true,
  );
  expect(submittedFieldsMatch(current, { rebookReminderText: 'hello' })).toBe(false);
  expect(submittedFieldsMatch(current, { lowStock: false })).toBe(true);
  expect(submittedFieldsMatch(current, { lowStock: true })).toBe(false);
});
