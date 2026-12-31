import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfflineBanner } from '../src/OfflineBanner';
import { appendPage, historyLine, historyTitle, type HistoryEntry } from '../src/history';
import { DICTIONARIES } from '../src/i18n';
import { BusinessNetwork } from '../src/network';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.ru;
afterEach(() => vi.unstubAllGlobals());

it.each(['manual', 'automatic'])(
  'clears the accessible banner after %s retry returns empty history',
  async (mode) => {
    vi.stubGlobal('__DEV__', false);
    const network = new BusinessNetwork();
    const render = () =>
      renderToStaticMarkup(createElement(OfflineBanner, { t, notice: network.snapshot() }));
    const read = vi.fn(async () => []).mockRejectedValueOnce(new Error('offline'));
    const result = network.send(read, true);
    await Promise.resolve();
    expect(render()).toContain(`aria-label="${t.offline.retry}"`);
    const retry = network.snapshot()!.retry!;
    if (mode === 'automatic') network.reconnect();
    else retry();
    expect(render()).toContain('aria-busy="true"');
    retry();
    network.reconnect();
    expect(render()).toContain('aria-busy="true"');
    expect(render()).toContain('aria-disabled="true"');
    expect(appendPage([], await result)).toEqual([]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(render()).toBe('');
  },
);

it('uses the localized fallback when the action is missing', () => {
  const entry = { id: '1', entityName: 'Ada' } as HistoryEntry;
  expect(historyTitle(entry, t)).toBe(`${t.history.otherChange}: Ada`);
});

it('keeps unknown action codes even when they match inherited properties', () => {
  expect(historyTitle({ action: 'constructor' } as HistoryEntry, t)).toBe('constructor');
});

it.each(['2026-02-29T11:00:00Z', '2026-12', '2026-12-31', '2026-12-31 '])(
  'does not invent a time for %s',
  (at) => {
    expect(historyLine({ at } as HistoryEntry, t, 'ru', 'UTC')).toBe(t.history.system);
  },
);
