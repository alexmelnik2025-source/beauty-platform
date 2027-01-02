import { useLargeText } from './screens/useLargeText';
import { colors } from './ui';
import { Text, type TextProps } from 'react-native';
import type { ClientLoyaltyCard } from './api';
import { fill, type Dictionary } from './i18n';
import { themedStyles } from './theme';

export function TierBadge({
  t,
  tier,
  color,
}: {
  t: Dictionary;
  tier: ClientLoyaltyCard['tier'];
  /** On a coloured card: only the outline, in this colour. */
  color?: string;
}) {
  const rawName = tier?.current?.name;
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!tier || !name || tier.next === undefined) return null;
  return (
    <BadgeText
      role="img"
      accessibilityLabel={fill(t.bonuses.tier, { name })}
      style={[
        styles.badge,
        color
          ? { color, borderColor: color, backgroundColor: 'transparent' }
          : tier.next
            ? styles.silver
            : styles.top,
      ]}
    >
      {tier.next ? name : `★ ${name}`}
    </BadgeText>
  );
}

function BadgeText({ style, ...props }: TextProps) {
  const large = useLargeText();
  return (
    <Text
      {...props}
      numberOfLines={large ? undefined : 1}
      style={[style, large && { maxWidth: '100%', flexShrink: 1 }]}
    />
  );
}

const styles = themedStyles(() => ({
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
    backgroundColor: colors.silver,
    borderColor: colors.silverBorder,
    color: colors.silverText,
    backgroundImage: `linear-gradient(135deg, ${colors.silverEdge}, ${colors.silverHighlight}, ${colors.silverEdge})`,
  },
}));
