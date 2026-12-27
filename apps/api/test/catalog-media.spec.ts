import { expect, it } from 'vitest';
import { catalogDescription } from '../src/shop/catalog-media';

it('reserves space for the ellipsis even without a word boundary', () => {
  expect(catalogDescription('a'.repeat(601))).toBe('a'.repeat(599) + '…');
});

it('keeps complete emoji when shortening HTML without sentence breaks', () => {
  for (const n of [597, 598, 599]) {
    const prefix = 'a'.repeat(n);
    expect(catalogDescription(`<div>Opis: ${prefix}&#x1F600;abc</div>`)).toBe(
      prefix + (n === 597 ? '😀…' : '…'),
    );
  }
});

it('does not split a joined emoji to fill the last few spaces', () => {
  const prefix = 'a'.repeat(596);
  expect(catalogDescription(prefix + '👩‍🔬abc')).toBe(prefix + '…');
});

it('keeps an exact fit and prefers whole words or sentences when shortening', () => {
  const full = 'a'.repeat(598) + '😀';
  expect(catalogDescription(full)).toBe(full);
  expect(catalogDescription('Krem '.repeat(121))).toBe('Krem '.repeat(120).trim() + '…');
  expect(catalogDescription('<p>Krem.</p>' + full)).toBe('Krem.');
});
