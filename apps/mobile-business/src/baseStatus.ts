import type { BaseIntegration, BaseSyncRun } from './api';
import { fill, type Dictionary } from './i18n';

/**
 * Task Q4: the "Base" card of "Mój sklep" in the business app — what an owner or a manager needs
 * on the phone: is Base connected, how many products came from it, when prices and stock were
 * last renewed and whether it went well, and "Synchronizuj teraz". Connecting and choosing the
 * catalogue stay in the cabinet ("Integracje"). No React Native here, so it
 * is tested with Vitest (test/baseStatus.test.ts).
 */

export type BaseCardState =
  /** No token: show the disconnected status. */
  | { kind: 'off' }
  /** Connected, but the token must be pasted again or step 2 is not done: fix it in the cabinet. */
  | { kind: 'fix'; reason: 'reconnect' | 'configure' }
  /** Working: products, the last renewal and the button. */
  | { kind: 'on' };

function validCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Reject incomplete connection data before it enters the salon cache. */
export function checkedBaseStatus(status: BaseIntegration): BaseIntegration {
  if (typeof status?.connected !== 'boolean') throw new Error('Missing Base connection status');
  if (!status.connected) return status;
  if (typeof status.tokenReadable !== 'boolean') throw new Error('Missing Base token status');
  if (
    !status.tokenReadable ||
    status.lastErrorCode === 'BASE_RECONNECT' ||
    status.inventoryId === null
  )
    return status;
  if (
    typeof status.inventoryId !== 'string' ||
    !status.inventoryId.trim() ||
    !validCount(status.importedProducts)
  )
    throw new Error('Invalid Base catalogue status');
  // Older catalogue responses omit the interval. Use the same default as the API.
  if (status.syncEveryMinutes === undefined) return { ...status, syncEveryMinutes: 60 };
  if (!Number.isSafeInteger(status.syncEveryMinutes) || status.syncEveryMinutes <= 0)
    throw new Error('Invalid Base sync interval');
  return status;
}

export function baseCardState(status: BaseIntegration): BaseCardState {
  if (!status.connected) return { kind: 'off' };
  if (!status.tokenReadable || status.lastErrorCode === 'BASE_RECONNECT') {
    return { kind: 'fix', reason: 'reconnect' };
  }
  if (!status.inventoryId) return { kind: 'fix', reason: 'configure' };
  return { kind: 'on' };
}

// Date.parse also accepts non-ISO inputs such as "0" as dates in the distant past.
function timestamp(iso: string | null): number {
  return typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(iso) ? Date.parse(iso) : NaN;
}

/** Time elapsed since a saved timestamp, or an empty string if the date is unavailable. */
export function agoText(iso: string | null, t: Dictionary, now = new Date()): string {
  const s = t.shop.base;
  const elapsed = now.getTime() - timestamp(iso);
  if (!Number.isFinite(elapsed)) return '';
  const minutes = Math.max(0, Math.floor(elapsed / 60_000));
  if (minutes < 1) return s.justNow;
  if (minutes < 60) return fill(s.minutesAgo, { n: String(minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return fill(s.hoursAgo, { n: String(hours) });
  const days = Math.floor(hours / 24);
  return fill(days === 1 ? s.dayAgo : s.daysAgo, { n: String(days) });
}

/** The renewal went through, but left out products saved for another country or currency. */
const SKIPPED_SOME = 'OTHER_MARKET';

/** The run did not go through at all (one that only skipped some products did). */
export function runFailed(run: BaseSyncRun): boolean {
  // Compact replies omit finishedAt. An explicit null means the run is still in progress.
  if (!run || run.finishedAt === null) return true;
  if (run.errorCode !== null && run.errorCode !== SKIPPED_SOME) return true;
  return !validCount(run.checked) || !validCount(run.changed) || !validCount(run.missing);
}

/** A failed import or renewal in the salon's words; unknown codes get the general sentence. */
export function baseErrorText(code: string, t: Dictionary): string {
  const e = t.shop.base.errors;
  switch (code) {
    case 'BASE_TOKEN_INVALID':
    case 'BASE_RECONNECT':
      return e.token;
    case 'TIMEOUT':
    case 'BASE_TIMEOUT':
    case 'BASE_UNREACHABLE':
      return e.unreachable;
    case 'BASE_SYNC_TOO_SOON':
      return e.tooSoon;
    case SKIPPED_SOME:
      return e.otherMarket;
    default:
      return e.other;
  }
}

/** The next scheduled stock/price update is due for this catalogue. */
export function isSyncOverdue(status: BaseIntegration, now = new Date()): boolean {
  const sync = timestamp(status.lastSyncAt);
  const last = Number.isFinite(sync) ? sync : timestamp(status.lastImportAt);
  return (
    status.importedProducts > 0 &&
    status.syncEveryMinutes > 0 &&
    now.getTime() - last >= status.syncEveryMinutes * 60_000
  );
}

/** The line under the products: when it was renewed last, or that it failed. */
export function lastSyncLine(status: BaseIntegration, t: Dictionary, now = new Date()): string {
  const s = t.shop.base;
  const when = agoText(status.lastSyncAt, t, now);
  if (status.lastErrorCode) {
    const why = baseErrorText(status.lastErrorCode, t);
    if (when && status.lastErrorCode === SKIPPED_SOME)
      return `${fill(s.syncedAt, { when })} ${why}`;
    return when ? fill(s.failedAt, { when, why }) : why;
  }
  const lastKnown = when || agoText(status.lastImportAt, t, now);
  return lastKnown ? fill(s.syncedAt, { when: lastKnown }) : s.neverSynced;
}

/** What "Synchronizuj teraz" did: "Sprawdzono 12 · zmieniono 2 · brak w Base: 1".
 * Why some products were skipped is said by the card's own warning (`lastSyncLine`). */
export function runResultText(run: BaseSyncRun, t: Dictionary): string {
  const s = t.shop.base;
  if (runFailed(run))
    return run?.errorCode && run.errorCode !== SKIPPED_SOME
      ? baseErrorText(run.errorCode, t)
      : s.errors.other;
  const parts = [
    fill(s.checked, { n: String(run.checked) }),
    fill(s.changed, { n: String(run.changed) }),
  ];
  if (run.missing > 0) parts.push(fill(s.missing, { n: String(run.missing) }));
  return parts.join(' · ');
}

/** Only owners and managers see the card (the API refuses others anyway). */
export function canSeeBase(role: 'owner' | 'manager' | 'staff'): boolean {
  return role !== 'staff';
}
