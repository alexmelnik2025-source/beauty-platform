import { colors } from './ui';
import { StyleSheet, Text } from 'react-native';
import type { ClientLoyaltyCard } from './api';
import { fill, type Dictionary } from './i18n';

export function TierBadge({ t, tier }: { t: Dictionary; tier: ClientLoyaltyCard['tier'] }) {
  const name = tier?.current?.name?.trim();
  if (!tier || !name) return null;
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
  top: { backgroundColor: colors.ink, borderColor: colors.ink, color: colors.card },
  silver: {
    backgroundColor: colors.line,
    borderColor: colors.silverBorder,
    color: colors.silverText,
    backgroundImage: `linear-gradient(135deg, ${colors.silverEdge}, ${colors.silverHighlight}, ${colors.silverEdge})`,
  },
});
