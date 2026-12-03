import { describe, expect, it, vi } from 'vitest';
import { bookingLinks, shareLink, shareText } from '../src/share';

const links = bookingLinks('https://salon.example', { slug: 'studio', defaultLocale: 'pl' })!;
const url = links.staffQr('Anna & Ola');
const content = { title: 'Studio', message: 'Studio — ' + url, url };

describe('booking link sharing', () => {
  it('falls back to the exact specialist address and can retry a denied copy', async () => {
    const webShare = vi.fn().mockRejectedValue(new Error('Share unavailable'));
    const copy = vi
      .fn()
      .mockRejectedValueOnce(new Error('Clipboard denied'))
      .mockResolvedValue(undefined);

    expect(await shareLink(content, { webShare, copy })).toBe('failed');
    expect(await shareLink(content, { webShare, copy })).toBe('copied');
    expect(copy.mock.calls).toEqual([[url], [url]]);
    expect(new URL(url).searchParams.get('staff')).toBe('Anna & Ola');
  });

  it('respects a cancelled share even when its exception has a different prototype', async () => {
    const webShare = vi.fn().mockRejectedValue({ name: 'AbortError' });
    const copy = vi.fn();
    expect(await shareLink(content, { webShare, copy })).toBe('cancelled');
    expect(await shareText({ title: 'Studio', message: links.embed }, { webShare, copy })).toBe(
      'cancelled',
    );
    expect(copy).not.toHaveBeenCalled();
  });
});
