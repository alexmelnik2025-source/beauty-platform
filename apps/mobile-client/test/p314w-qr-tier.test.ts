import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { QrView } from '../src/QrView';
import { TierBadge } from '../src/TierBadge';
import { DICTIONARIES } from '../src/i18n';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function qr(text: string, label = 'Kod QR') {
  return render(createElement(QrView, { text, label }));
}

it.each([null, undefined, 42, '  '])(
  'hides an invalid QR payload (%s) after a valid code',
  (text) => {
    expect(qr('ABC')).toContain('<svg');
    expect(qr(text as string)).toBe('');
  },
);

it('keeps the QR labelled without exposing its payload when the label is blank', () => {
  const markup = qr('private-code', '  ');
  expect(markup).toContain('aria-label="QR"');
  expect(markup).not.toContain('private-code');
  expect(qr('private-code', 'Kod odbioru')).toContain('aria-label="Kod odbioru"');
});

const tier = {
  basis: 'visits' as const,
  periodDays: 90,
  value: 4,
  current: { name: ' Gold ', discountPercent: 5 },
  next: null,
};

it.each([42, null, '  '])('omits a badge with an invalid tier name (%s)', (name) => {
  expect(
    TierBadge({
      t: DICTIONARIES.pl,
      tier: { ...tier, current: { ...tier.current, name: name as string } },
    }),
  ).toBeNull();
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'labels the badge in %s without reading the star',
  (locale) => {
    const t = DICTIONARIES[locale];
    const badge = TierBadge({ t, tier });
    expect(badge?.props.children).toBe('★ Gold');
    expect(badge?.props.accessibilityLabel).toBe(t.bonuses.tier.replace('{name}', 'Gold'));
  },
);
