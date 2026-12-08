import { expect, it } from '@jest/globals';
import { bookingLinks } from '../src/share';

it.each(['studio-a', 'studio-b'])(
  'uses the selected salon %s for the main link and staff QR',
  (slug) => {
    const links = bookingLinks('https://salon.example', { slug, defaultLocale: 'pl' });
    expect(links?.short).toBe('https://salon.example/s/' + slug);
    expect(links?.staffQr('Anna & Ola')).toBe(
      links?.short + '?utm_source=qr&staff=Anna%20%26%20Ola',
    );
  },
);
