import { Text, View } from 'react-native';
import type { Locale } from '../api';
import { colors, Pressable } from '../ui';
import { wrapText } from './profile/text';
import { useLargeText } from './useLargeText';
import { walletWords } from './walletWords';
import { themedStyles } from '../theme';

export type WalletTab = 'bonuses' | 'vouchers';

/** "Bonusy" | "Bony" at the top of the wallet. */
export function WalletTabs(props: {
  locale: Locale;
  label: string;
  selected: WalletTab;
  onSelect: (tab: WalletTab) => void;
}) {
  const large = useLargeText();
  const words = walletWords[props.locale];
  return (
    <View
      role="tablist"
      aria-orientation={large ? 'vertical' : 'horizontal'}
      aria-label={(typeof props.label === 'string' && props.label.trim()) || words.subtitle}
      style={[styles.tabs, large && { flexDirection: 'column' }]}
    >
      {(['bonuses', 'vouchers'] as const).map((tab) => {
        const selected = tab === props.selected;
        const label = words[tab];
        return (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            aria-selected={selected}
            onPress={() => props.onSelect(tab)}
            style={[styles.tab, !large && { flex: 1 }, selected && styles.on]}
          >
            <Text style={[styles.text, selected && { color: colors.onAccent }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = themedStyles(() => ({
  tabs: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 14,
    backgroundColor: colors.soft,
  },
  tab: {
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 8,
    borderRadius: 11,
  },
  on: { backgroundColor: colors.accent },
  text: {
    ...wrapText,
    maxWidth: '100%',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    color: colors.ink,
  },
}));
