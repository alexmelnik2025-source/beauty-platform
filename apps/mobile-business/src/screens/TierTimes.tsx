import { useState } from 'react';
import { Text, View } from 'react-native';
import type { Locale } from '../api';
import { themedStyles } from '../theme';
import { MAX_TIMES, MIN_TIMES, timesText, USUAL_TIMES } from '../tiers';
import { tierWords } from '../tierWords';
import { colors, Pressable } from '../ui';
import { styles as layout } from './LoyaltyControls';

/** "Więcej bonusów": ×1, ×1,2, ×1,5, ×2, or any tenth up to ×3 under "Inne". */
export function TierTimes({
  value,
  locale,
  tier,
  disabled,
  onChange,
}: {
  value: number;
  locale: Locale;
  /** The tier's name: with several tiers open a screen reader has to say which one. */
  tier: string;
  disabled: boolean;
  onChange: (tenths: number) => void;
}) {
  const w = tierWords[locale];
  const [other, setOther] = useState(!USUAL_TIMES.includes(value));
  const chip = (label: string, selected: boolean, onPress: () => void) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${tier}`}
      accessibilityState={{ selected, disabled }}
      aria-pressed={selected}
      disabled={disabled}
      onPress={onPress}
      style={[styles.chip, selected && layout.black]}
    >
      <Text style={[layout.bold, selected && layout.white]}>{label}</Text>
    </Pressable>
  );
  const step = (label: string, sign: string, next: number) => {
    const blocked = disabled || next < MIN_TIMES || next > MAX_TIMES;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${tier}`}
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        onPress={() => onChange(next)}
        style={[styles.chip, blocked && { opacity: 0.4 }]}
      >
        <Text style={layout.rate}>{sign}</Text>
      </Pressable>
    );
  };
  return (
    <View role="group" aria-label={`${w.more}, ${tier}`} style={{ gap: 8 }}>
      <View style={styles.chips}>
        {USUAL_TIMES.map((tenths) =>
          chip(timesText(tenths), !other && value === tenths, () => {
            setOther(false);
            onChange(tenths);
          }),
        )}
        {chip(w.other, other, () => setOther(true))}
      </View>
      {other ? (
        <View style={styles.chips}>
          {step(w.less, '−', value - 1)}
          <Text role="status" style={[layout.rate, styles.value]}>
            {timesText(value)}
          </Text>
          {step(w.more, '+', value + 1)}
        </View>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  chip: {
    minWidth: 48,
    minHeight: 44,
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  value: { minWidth: 56, textAlign: 'center' },
}));
