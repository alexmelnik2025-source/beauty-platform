import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { QrView } from '../src/QrView';
import { encodeQr } from '../src/qr';
import { shareTools } from '../src/screens/shareTools';
import { shareMessage, shareSalon } from '../src/share';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => {
  vi.unstubAllGlobals();
});

const prefix = 'https://example.org/book?ref=';
const link = prefix.padEnd(2330, 'x');
const first = shareMessage('{name} {url}', 'Łódź', link + '1');
const second = shareMessage('{name} {url}', 'Kraków', link + '2');

function graphic(text: string, label: string) {
  return render(createElement(QrView, { text, label }));
}

it('keeps the new salon’s QR and accessible name after a late cancellation for a nearly identical link', async () => {
  const menu = Promise.withResolvers<void>();
  const share = vi.fn().mockReturnValueOnce(menu.promise).mockResolvedValue(undefined);
  const writeText = vi.fn();
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });

  const previous = graphic(first.url, first.title);
  expect(previous).toContain('aria-label="Łódź"');
  const pending = shareSalon(first, shareTools());
  expect(graphic('', second.title)).toBe('');

  const current = graphic(second.url, second.title);
  expect(current.match(/aria-label="[^"]*"/g)).toEqual(['aria-label="Kraków"']);
  expect(current).toContain('role="img"');
  expect(encodeQr(second.url).version).toBe(40);
  expect(current).toContain('<svg');
  expect(current.match(/<path[^>]+>/)?.[0]).not.toBe(previous.match(/<path[^>]+>/)?.[0]);

  menu.reject(new DOMException('Closed', 'AbortError'));
  await expect(pending).resolves.toBe('cancelled');
  expect(graphic(second.url, second.title)).toBe(current);
  await expect(shareSalon(second, shareTools())).resolves.toBe('shared');
  expect(share).toHaveBeenLastCalledWith({
    title: second.title,
    text: second.title,
    url: second.url,
  });
  expect(writeText).not.toHaveBeenCalled();
});

it('isolates a late clipboard failure from another share and allows retry for an oversized QR link', async () => {
  const oversized = shareMessage('{name} {url}', first.title, first.url + '0');
  expect(graphic(oversized.url, oversized.title)).toBe('');
  const clipboard = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const writeText = vi.fn(() => {
    started.resolve();
    return clipboard.promise;
  });
  const share = vi
    .fn()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });

  const pending = shareSalon(oversized, shareTools());
  await started.promise;
  expect(writeText).toHaveBeenCalledWith(oversized.url);
  await expect(shareSalon(second, shareTools())).resolves.toBe('shared');
  clipboard.reject(new Error('Clipboard denied'));
  await expect(pending).resolves.toBe('failed');
  await expect(shareSalon(oversized, shareTools())).resolves.toBe('shared');
  expect(share).toHaveBeenLastCalledWith({
    title: first.title,
    text: first.title,
    url: oversized.url,
  });
  expect(writeText).toHaveBeenCalledTimes(1);
});
