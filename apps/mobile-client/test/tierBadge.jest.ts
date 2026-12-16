import { expect, it, jest } from '@jest/globals';
import { TierBadge } from '../src/TierBadge';
import { DICTIONARIES } from '../src/i18n';

jest.mock('react-native', () => ({
  Text: 'span',
  Platform: { select: (options: { default: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
}));

const t = DICTIONARIES.pl;
const tier = {
  basis: 'visits' as const,
  periodDays: 90,
  value: 4,
  current: { name: 'Srebro', discountPercent: 5 },
  next: null,
};

it('shows a black starred badge even when the top tier is called Srebro', () => {
  const badge = TierBadge({ t, tier });
  expect(badge?.props.style).toContainEqual(
    expect.objectContaining({ backgroundColor: '#111111', color: '#ffffff' }),
  );
  expect(badge?.props.children).toBe('★ Srebro');
  expect(badge?.props.accessibilityLabel).toBe('Twój poziom: Srebro');
});

it('shows the same name on silver when a next tier exists', () => {
  const badge = TierBadge({
    t,
    tier: { ...tier, next: { name: 'Gold', threshold: 5, missing: 1 } },
  });
  expect(badge?.props.style).toContainEqual(
    expect.objectContaining({
      backgroundImage: expect.stringContaining('linear-gradient'),
      borderColor: '#bcbcbc',
    }),
  );
  expect(badge?.props.children).toBe('Srebro');
});

it('renders nothing without a current tier', () => {
  expect(TierBadge({ t, tier: null })).toBeNull();
  expect(TierBadge({ t, tier: { ...tier, current: null } })).toBeNull();
});
