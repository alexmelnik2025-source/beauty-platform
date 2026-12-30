import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { encodeQr } from '../src/qr';
import { QrView } from '../src/QrView';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function graphic(text: unknown, label: unknown, module?: number) {
  return render(createElement(QrView, { text: text as string, label: label as string, module }));
}

it('rejects missing and malformed payloads consistently before and after caching', () => {
  for (const value of [undefined, null, { length: 3000 }, ['ABC']]) {
    expect(() => encodeQr(value as unknown as string)).toThrow(TypeError);
    expect(graphic(value, 'QR')).toBe('');
    expect(encodeQr('ABC').size).toBe(21);
  }
});

it('hides an oversized code and restores the full symbol at the UTF-8 limit', () => {
  const full = '💈'.repeat(582) + 'abc';
  expect(graphic('ABC', 'QR')).toContain('<svg');
  expect(graphic(full + 'd', 'QR')).toBe('');
  expect(graphic(full, 'QR')).toContain('viewBox="0 0 185 185"');
});

it('exposes one updated image label while keeping the cached drawing decorative', () => {
  const code = 'pickup-123';
  for (const label of [undefined, {}, 'Код отримання']) {
    const html = graphic(code, label);
    expect(html.match(/role="img"/g)).toHaveLength(1);
    expect(html).toContain(`aria-label="${typeof label === 'string' ? label : 'QR'}"`);
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(html).not.toContain(code);
  }
});

it.each([0, -1, NaN, Infinity])('keeps the code visible with invalid module size %s', (size) => {
  expect(graphic('ABC', 'QR', size)).toBe(graphic('ABC', 'QR'));
});
