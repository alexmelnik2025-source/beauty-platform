import { expect, it, vi } from 'vitest';
import type { BaseIntegration, BaseSyncRun } from '../src/api';
import { parseBarcode } from '../src/barcode';
import {
  baseCardState,
  checkedBaseStatus,
  lastSyncLine,
  runFailed,
  runResultText,
} from '../src/baseStatus';
import { DICTIONARIES, fill } from '../src/i18n';
import { importSelected, startProgress } from '../src/productImport';

it.each([
  ['01234565', '02 134565'],
  ['5901234123457', '5902 134123457'],
])('rejects adjacent digits swapped across a scanner gap in %s', (ean, swapped) => {
  expect(parseBarcode(ean)).toBe(ean);
  expect(parseBarcode(swapped)).toBeUndefined();
});

it('keeps an unknown market error distinct from a successful partial sync', () => {
  const lastErrorCode = 'OTHER_MARKET_FAILED';
  const now = new Date('2027-01-01T10:00:00Z');
  const status = checkedBaseStatus({
    connected: true,
    tokenReadable: true,
    inventoryId: '1',
    importedProducts: 0,
    syncEveryMinutes: 60,
    lastSyncAt: now.toISOString(),
    lastErrorCode,
  } as BaseIntegration);
  const run = {
    checked: 0,
    changed: 0,
    missing: 0,
    errorCode: lastErrorCode,
    finishedAt: status.lastSyncAt,
  } as BaseSyncRun;

  expect(baseCardState(status)).toEqual({ kind: 'on' });
  expect(runFailed(run)).toBe(true);
  for (const t of Object.values(DICTIONARIES)) {
    const s = t.shop.base;
    expect(runResultText(run, t)).toBe(s.errors.other);
    expect(lastSyncLine(status, t, now)).toBe(
      fill(s.failedAt, { when: s.justNow, why: s.errors.other }),
    );
  }
});

it('retries a repeated Base code once after an empty reply and preserves distinct leading zeros', async () => {
  const codes = ['036000291452', '0036000291452'] as const;
  const products = [...codes, codes[0]].map((key) => ({
    key,
    name: 'Wax',
    stock: 1,
    priceGrosze: 1000,
  }));
  const channels = { online: false, inSalonShop: true };
  const fromBase = vi
    .fn()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ created: 1, updated: 1, skipped: [] });
  const progress = startProgress(0);
  const run = () =>
    importSelected(
      { fromBase, fromFile: vi.fn(), page: vi.fn(), preview: vi.fn() },
      { feedId: null, products, unreadable: 0 },
      new Set(codes),
      channels,
      new AbortController().signal,
      progress,
    );

  await expect(run()).rejects.toThrow('Incomplete import result');
  expect(progress).toEqual(startProgress(0));
  await expect(run()).resolves.toMatchObject({ loaded: 2, skipped: 0 });
  expect(progress.done).toEqual(new Set(codes));
  await run();
  expect(fromBase).toHaveBeenCalledTimes(2);
  const batch = codes.map((externalId) => ({ externalId, ...channels }));
  expect(fromBase.mock.calls.map(([rows]) => rows)).toEqual([batch, batch]);
});
