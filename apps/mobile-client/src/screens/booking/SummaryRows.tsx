import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { themedStyles } from '../../theme';
import { colors, Pressable } from '../../ui';
import { useLargeText } from '../useLargeText';

export interface SummaryRow {
  key: string;
  label: string;
  value: string;
  a11yLabel?: string;
  /** For a row that opens what it holds under the list. */
  expanded?: boolean;
  onPress: () => void;
}

/** What can be added to a booking, or corrected in it: one line each. */
export function SummaryRows({ rows, disabled }: { rows: SummaryRow[]; disabled: boolean }) {
  const large = useLargeText();
  // The products may arrive during a tap: a new row waits for its end, so that nothing moves away.
  const [pressedWith, setPressedWith] = useState<string[] | null>(null);
  useEffect(() => {
    if (disabled) setPressedWith(null);
  }, [disabled]);
  const shown = pressedWith ? rows.filter((row) => pressedWith.includes(row.key)) : rows;
  if (!shown.length) return null;
  return (
    <View style={styles.card}>
      {shown.map((row, index) => (
        <Pressable
          key={row.key}
          testID={`summary-${row.key}`}
          accessibilityRole="button"
          accessibilityLabel={row.a11yLabel ?? `${row.label}: ${row.value}`}
          accessibilityState={{ disabled, expanded: row.expanded }}
          aria-expanded={row.expanded}
          disabled={disabled}
          onPressIn={() => setPressedWith(shown.map((each) => each.key))}
          onPressOut={() => setPressedWith(null)}
          onPress={row.onPress}
          style={({ pressed }) => [
            styles.row,
            index > 0 && styles.divided,
            large && styles.stacked,
            pressed && { opacity: 0.6 },
          ]}
        >
          <Text style={styles.label}>{row.label}</Text>
          <View style={[styles.end, large && styles.stackedEnd]}>
            <Text
              numberOfLines={large ? undefined : 2}
              style={[styles.value, large && { lineHeight: undefined }]}
            >
              {row.value}
            </Text>
            <Text aria-hidden style={styles.chevron}>
              {row.expanded ? '⌄' : '›'}
            </Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  // A value that does not fit next to its name goes under it: a phone number is never cut.
  row: {
    minHeight: 52,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
    rowGap: 4,
    paddingVertical: 10,
  },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  stacked: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'flex-start' },
  label: { flexShrink: 1, maxWidth: '100%', color: colors.ink, fontSize: 15, fontWeight: '600' },
  end: {
    flexGrow: 1,
    flexShrink: 1,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  stackedEnd: { flexGrow: 0, justifyContent: 'flex-start' },
  value: { flexShrink: 1, color: colors.muted, fontSize: 15, lineHeight: 20, textAlign: 'right' },
  chevron: { color: colors.muted, fontSize: 18, lineHeight: 24 },
}));
