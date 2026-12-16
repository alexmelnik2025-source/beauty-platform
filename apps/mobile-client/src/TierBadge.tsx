import { StyleSheet, Text } from 'react-native';
import type { ClientLoyaltyCard } from './api';
import { fill, type Dictionary } from './i18n';

export function TierBadge({ t, tier }: { t: Dictionary; tier: ClientLoyaltyCard['tier'] }) {
  if (!tier?.current) return null;
  const { name } = tier.current;
  return (
    <Text
      accessibilityLabel={fill(t.bonuses.tier, { name })}
      numberOfLines={1}
      ellipsizeMode="tail"
      style={[styles.badge, tier.next ? styles.silver : styles.top]}
    >
      {tier.next ? name : `★ ${name}`}
    </Text>
  );
}

const styles = StyleSheet.create({
  badge: {
    maxWidth: '40%',
    overflow: 'hidden',
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
    fontSize: 12,
    fontWeight: '700',
  },
  top: { backgroundColor: '#111111', borderColor: '#111111', color: '#ffffff' },
  silver: {
    backgroundColor: '#e2e2e2',
    borderColor: '#bcbcbc',
    color: '#222222',
    backgroundImage: 'linear-gradient(135deg, #d6d6d6, #f8f8f8, #d6d6d6)',
  },
});
