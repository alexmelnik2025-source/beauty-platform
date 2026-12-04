import { expect, it } from 'vitest';
import type { PermissionCatalog, StaffList } from '../src/api';
import { blockTargets } from '../src/blocks';
import { DICTIONARIES } from '../src/i18n';

const staff = [
  { id: 'one', displayName: 'Anna', active: true },
  { id: 'two', displayName: 'Ola', active: true },
  { id: 'old', displayName: 'Jan', active: false },
] as StaffList;

it.each([
  ['staff', false, false, []],
  ['staff', true, false, ['one']],
  ['staff', false, true, ['one', 'two']],
  ['manager', false, false, [null, 'one', 'two']],
] as const)(
  'offers allowed block targets for %s (own %s, reception %s)',
  (role, blockOwnTime, frontDesk, expected) => {
    const me = { role, permissions: { blockOwnTime, frontDesk } } as PermissionCatalog['me'];
    expect(blockTargets(me, staff, 'one').map((t) => t.staffId)).toEqual(expected);
  },
);

it.each(Object.entries(DICTIONARIES))('resolves the block and schedule labels in %s', (_, t) => {
  for (const [section, labels] of Object.entries({
    blocks: t.blocks,
    schedule: t.schedule,
    touch: t.touch,
  })) {
    for (const [key, value] of Object.entries(labels)) {
      expect(value.trim()).not.toBe('');
      expect(value).not.toBe(section + '.' + key);
    }
  }
});
