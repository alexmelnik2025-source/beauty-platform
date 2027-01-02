import { useEffect, useId, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, ClientLoyaltyCard, Locale } from '../api';
import { useSingleTap } from './profile/useSingleTap';
import { tierText } from '../bonus';
import type { Dictionary } from '../i18n';
import { TierBadge } from '../TierBadge';
import { colors, Pressable } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { themedStyles } from '../theme';

export function SalonTierRow({
  large,
  api,
  slug,
  t,
  locale,
  onPress,
}: {
  api: ClientApi;
  large?: boolean;
  slug: string;
  t: Dictionary;
  locale: Locale;
  onPress: () => void;
}) {
  const open = useSingleTap(onPress);
  const detailId = useId();
  const [card, setCard] = useState<ClientLoyaltyCard>();
  useEffect(() => {
    let live = true;
    setCard(undefined);
    void withNetworkTimeout(api.loyalty())
      .then(({ items }) => {
        if (live) setCard(items.find((item) => item?.bookingSlug === slug));
      })
      .catch(() => {
        // The optional loyalty summary should never block booking.
      });
    return () => {
      live = false;
    };
  }, [api, slug]);

  if (!card?.enabled || card.bookingSlug !== slug) return null;
  const name = card.tier?.current?.name;
  if (typeof name !== 'string' || !name.trim()) return null;
  const next = card.tier?.next;
  if (next === undefined) return null;
  if (
    next !== null &&
    ((card.tier?.basis !== 'visits' && card.tier?.basis !== 'spend') ||
      typeof next.name !== 'string' ||
      !next.name.trim() ||
      !Number.isSafeInteger(next.missing) ||
      next.missing < 0)
  )
    return null;
  const tier = tierText(t, card, locale);
  if (!tier) return null;
  return (
    <Pressable
      role="button"
      accessibilityLabel={tier.title}
      aria-describedby={detailId}
      accessibilityHint={`${tier.detail}. ${t.bonuses.tab}`}
      onPress={open}
      style={styles.row}
    >
      {!large && <TierBadge t={t} tier={card.tier} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.title}>{tier.title}</Text>
        <Text nativeID={detailId} style={styles.detail}>
          {tier.detail}
        </Text>
      </View>
      <Text style={styles.arrow}>›</Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  title: { fontSize: 14, fontWeight: '700', color: colors.ink },
  detail: { fontSize: 13, color: colors.muted },
  arrow: { fontSize: 20, color: colors.muted },
}));
