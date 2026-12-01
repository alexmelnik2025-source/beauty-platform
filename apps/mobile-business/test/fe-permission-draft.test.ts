import { expect, it } from 'vitest';
import { applyExceptionDraft, type PermissionMap } from '../src/rights';

it('applies catalog changes together and preserves other stored exceptions', () => {
  const saved: PermissionMap = Object.freeze({ viewClientContacts: true, editClientNotes: false });
  expect(
    applyExceptionDraft(
      saved,
      [
        { key: 'viewClientContacts', default: false },
        { key: 'viewClientNotes', default: false },
        { key: 'viewOwnEarnings', default: true },
      ],
      {
        viewClientContacts: 'category',
        viewClientNotes: 'yes',
        viewOwnEarnings: 'no',
        editClientNotes: 'yes',
      },
    ),
  ).toEqual({ editClientNotes: false, viewClientNotes: true, viewOwnEarnings: false });
  expect(applyExceptionDraft(saved, [])).toBe(saved);
});
