import { expect, it } from 'vitest';
import type { BaseIntegration } from '../src/api';
import { isSyncOverdue, lastSyncLine } from '../src/baseStatus';
import { DICTIONARIES } from '../src/i18n';

const now = new Date('2026-12-03T12:00:00Z');
const status: BaseIntegration = {
  connected: true,
  tokenReadable: true,
  tokenHint: '1234',
  inventoryId: '1',
  inventoryName: 'Salon',
  priceGroupId: '1',
  warehouseId: '1',
  importedProducts: 10,
  lastSyncAt: '2026-12-03T11:00:00Z',
  lastImportAt: '2026-12-01T12:00:00Z',
  syncEveryMinutes: 60,
  lastErrorCode: null,
  orders: {
    enabled: false,
    newStatusId: null,
    handedStatusId: null,
    cancelledStatusId: null,
    failing: 0,
  },
};

it('uses the configured interval and only reports overdue updates for imported stock', () => {
  expect(isSyncOverdue(status, now)).toBe(true);
  expect(isSyncOverdue({ ...status, syncEveryMinutes: 61 }, now)).toBe(false);
  expect(isSyncOverdue({ ...status, importedProducts: 0 }, now)).toBe(false);
  expect(isSyncOverdue({ ...status, lastSyncAt: '2026-12-03T12:03:00Z' }, now)).toBe(false);
});

it('falls back to the last import when a successful sync has no usable timestamp', () => {
  for (const lastSyncAt of [null, 'invalid']) {
    const imported = { ...status, lastSyncAt };
    expect(isSyncOverdue(imported, now)).toBe(true);
    expect(lastSyncLine(imported, DICTIONARIES.pl, now)).toContain('2 dni temu');
    expect(isSyncOverdue({ ...imported, lastImportAt: null }, now)).toBe(false);
  }
});
