import { expect, it } from 'vitest';
import type { BaseIntegration, BaseSyncRun } from '../src/api';
import {
  checkedBaseStatus,
  isSyncOverdue,
  lastSyncLine,
  runFailed,
  runResultText,
} from '../src/baseStatus';
import { DICTIONARIES } from '../src/i18n';

const now = new Date('2026-10-25T02:00:00+01:00');
const status = {
  connected: true,
  tokenReadable: true,
  inventoryId: '1',
  importedProducts: 3,
  syncEveryMinutes: 60,
  lastImportAt: '2026-10-25T01:55:00+02:00',
  lastSyncAt: '2026-10-25T02:00:00+02:00',
  lastErrorCode: null,
} as BaseIntegration;

it.each([
  { connected: true },
  { connected: true, tokenReadable: true },
  { ...status, tokenReadable: 'false' },
  { ...status, inventoryId: '  ' },
  { ...status, importedProducts: undefined },
  { ...status, syncEveryMinutes: '60' },
])('rejects incomplete or misleading connection data %j before caching', (body) => {
  expect(() => checkedBaseStatus(body as BaseIntegration)).toThrow();
});

it('preserves explicit repair states and a catalogue with no products', () => {
  for (const body of [
    { ...status, tokenReadable: false },
    { ...status, inventoryId: null },
    { ...status, importedProducts: 0 },
  ]) {
    expect(checkedBaseStatus(body)).toBe(body);
  }
});

it('uses the API default for a catalogue without an interval', () => {
  const { syncEveryMinutes, ...catalogue } = status;
  expect(checkedBaseStatus(catalogue as BaseIntegration).syncEveryMinutes).toBe(syncEveryMinutes);
});

it('counts elapsed time across the repeated hour at the exact deadline', () => {
  expect(isSyncOverdue(status, new Date(now.getTime() - 1))).toBe(false);
  expect(isSyncOverdue(status, now)).toBe(true);
  expect(lastSyncLine(status, DICTIONARIES.pl, now)).toContain('1 godz. temu');
});

it.each([0, '0'])('ignores %j instead of treating zero as January 2000', (lastSyncAt) => {
  const recent = {
    ...status,
    lastSyncAt,
    lastImportAt: '2026-10-25T01:59:00+01:00',
  } as unknown as BaseIntegration;
  expect(isSyncOverdue(recent, now)).toBe(false);
  expect(lastSyncLine(recent, DICTIONARIES.pl, now)).toContain('1 min temu');
});

it('does not date a sync failure using an earlier import', () => {
  const failed = { ...status, lastSyncAt: null, lastErrorCode: 'BASE_UNREACHABLE' };
  for (const t of Object.values(DICTIONARIES)) {
    expect(lastSyncLine(failed, t, now)).toBe(t.shop.base.errors.unreachable);
  }
});

it.each([null, {}, { checked: 1 }, { checked: 1, changed: 0, missing: -1 }])(
  'does not report an incomplete run as successful %j',
  (body) => {
    const run = body as BaseSyncRun;
    expect(runFailed(run)).toBe(true);
    expect(runResultText(run, DICTIONARIES.pl)).toBe(DICTIONARIES.pl.shop.base.errors.other);
  },
);
