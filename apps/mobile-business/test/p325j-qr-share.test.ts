import { expect, it, vi } from 'vitest';
import { encodeQr, fitsQr } from '../src/qr';
import { bookingLinks, shareLink } from '../src/share';

const base = 'https://salon.example';
const salon = { defaultLocale: 'pl', slug: 'studio' } as const;
const content = { title: 'Salon', message: 'Studio', url: base + '/s/studio' };

it.each(['', '   ', base + '/a\ud800', base + '/a\u0000'])(
  'rejects an empty or damaged URL before QR generation and sharing (case %#)',
  async (url) => {
    const tools = { native: vi.fn(), webShare: vi.fn(), copy: vi.fn() };
    expect(await shareLink({ ...content, url }, tools)).toBe('failed');
    expect(tools.native).not.toHaveBeenCalled();
    expect(tools.webShare).not.toHaveBeenCalled();
    expect(tools.copy).not.toHaveBeenCalled();
    expect(bookingLinks(url, salon)).toBeNull();
  },
);

it('checks the full salon QR in bytes without truncating longer links for sharing', async () => {
  const path = base + '/💈';
  const qr = bookingLinks(path, salon)!.qr;
  const slug = salon.slug + 'a'.repeat(2331 - new TextEncoder().encode(qr).length);
  const limit = bookingLinks(path, { ...salon, slug })!.qr;
  expect(fitsQr(limit)).toBe(true);
  expect(encodeQr(limit).version).toBe(40);
  expect(bookingLinks(path, { ...salon, slug: slug + 'a' })).toBeNull();
  const url = limit + '&staff=abc';
  expect(fitsQr(url)).toBe(false);
  expect(() => encodeQr(url)).toThrow(RangeError);
  const copy = vi.fn();
  expect(await shareLink({ ...content, url }, { copy })).toBe('copied');
  expect(copy).toHaveBeenCalledWith(url);
});

it('does not copy after cancellation and allows a retry after both browser tools fail', async () => {
  const webShare = vi
    .fn()
    .mockRejectedValueOnce({ name: 'AbortError' })
    .mockRejectedValueOnce(new Error('blocked'))
    .mockResolvedValueOnce(undefined);
  const copy = vi.fn().mockRejectedValue(new Error('denied'));
  const send = () => shareLink(content, { webShare, copy });
  expect(await send()).toBe('cancelled');
  expect(copy).not.toHaveBeenCalled();
  expect(await send()).toBe('failed');
  expect(copy).toHaveBeenCalledExactlyOnceWith(content.url);
  expect(await send()).toBe('shared');
  expect(copy).toHaveBeenCalledTimes(1);
});

it('does not fall back to the clipboard after native dismissal or failure', async () => {
  const native = vi
    .fn()
    .mockResolvedValueOnce({ action: 'dismissedAction' })
    .mockRejectedValueOnce(new Error('unavailable'));
  const copy = vi.fn();
  expect(await shareLink(content, { native, copy })).toBe('cancelled');
  expect(await shareLink(content, { native, copy })).toBe('failed');
  expect(copy).not.toHaveBeenCalled();
});
