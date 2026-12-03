import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { QrView } from '../src/QrView';
import { bookingUrl } from '../src/api';
import { encodeQr, qrRuns } from '../src/qr';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('draws the current booking link with four clear modules on all sides after switching salons', () => {
  const links = ['studio', 'studio-nova', 'studio'].map((slug) =>
    bookingUrl('https://example.pl', 'pl', slug),
  );
  for (const text of links) {
    const qr = encodeQr(text);
    const markup = render(createElement(QrView, { text, label: 'Kod QR' }));
    expect(markup).toContain(`viewBox="0 0 ${qr.size + 8} ${qr.size + 8}"`);
    const path = markup.match(/<path[^>]* d="([^"]+)"/)![1]!;
    const runs = [...path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)];
    expect(runs.map(([segment]) => segment).join('')).toBe(path);
    expect(
      runs.map(([, x, y, width, back]) => [Number(x), Number(y), Number(width), Number(back)]),
    ).toEqual(qrRuns(qr).map(({ x, y, length }) => [x + 4, y + 4, length, length]));
  }
});
