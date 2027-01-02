import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { DICTIONARIES, pickLocale } from '../src/i18n';
import { BusinessNetwork } from '../src/network';
import { OfflineBanner } from '../src/OfflineBanner';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => vi.unstubAllGlobals());

it('restores retry in the newly selected language when the first reconnect fails', async () => {
  vi.stubGlobal('__DEV__', false);
  const network = new BusinessNetwork();
  const render = (saved: string) =>
    renderToStaticMarkup(
      createElement(OfflineBanner, {
        notice: network.snapshot(),
        t: DICTIONARIES[pickLocale(saved)],
      }),
    );
  const reconnect = Promise.withResolvers<string>();
  const read = vi
    .fn(async () => 'online')
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(reconnect.promise);
  const result = network.send(read, true);
  await vi.waitFor(() => expect(network.snapshot()?.retry).toBeTypeOf('function'));
  const initial = render('constructor');
  expect(initial).toContain(DICTIONARIES.pl.offline.title);
  expect(initial).toContain(`aria-label="${DICTIONARIES.pl.offline.retry}"`);

  network.reconnect();
  const busy = render('uk');
  expect(busy).toContain(DICTIONARIES.uk.offline.title);
  expect(busy).toContain('aria-busy="true"');
  reconnect.reject(new Error('lost connection again'));
  await vi.waitFor(() => expect(network.snapshot()?.retry).toBeTypeOf('function'));
  const ready = render('uk');
  expect(ready).toContain(`aria-label="${DICTIONARIES.uk.offline.retry}"`);
  expect(ready).not.toContain('aria-disabled="true"');
  expect(ready).not.toContain('aria-busy="true"');

  network.snapshot()!.retry!();
  await expect(result).resolves.toBe('online');
  expect(render('uk')).toBe('');
});
