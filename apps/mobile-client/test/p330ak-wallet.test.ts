import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { TierBadge } from '../src/TierBadge';
import { WalletProgress } from '../src/screens/WalletProgress';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('exposes the full localized tier name as one badge in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const name = 'Gold'.repeat(20);
  for (const next of [null, { name: 'Platinum', threshold: 5, missing: 1 }]) {
    const tier = {
      basis: 'visits' as const,
      periodDays: 90,
      value: 4,
      current: { name, discountPercent: 5 },
      next,
    };
    const html = render(createElement(TierBadge, { t, tier }));
    expect(html).toContain(`aria-label="${fill(t.bonuses.tier, { name })}"`);
    expect(html).toContain('role="img"');
    expect(html).toContain(`>${next ? '' : '★ '}${name}<`);
  }
});

it.each([
  [-3, 0],
  [1, 25],
  [7, 100],
])('keeps the displayed and announced balance in range for %i of 4', (value, percent) => {
  const html = render(
    createElement(WalletProgress, { label: 'Saldo', value, total: 4, dark: true }),
  );
  expect(html).toContain('role="progressbar"');
  expect(html).toContain('aria-label="Saldo"');
  expect(html).toContain('aria-valuemin="0"');
  expect(html).toContain('aria-valuemax="100"');
  expect(html).toContain(`aria-valuenow="${percent}"`);
  expect(html).toContain(`width:${percent}%`);
});

it('omits a progress bar when the server returns a null balance', () => {
  const { value } = JSON.parse('{"value":null}') as { value: number };
  expect(render(createElement(WalletProgress, { label: 'Saldo', value, total: 4 }))).toBe('');
});
