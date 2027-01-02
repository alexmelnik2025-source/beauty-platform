import { useLargeText } from './useLargeText';
import { useId, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, Pressable } from '../ui';
import { themedStyles, useBranded } from '../theme';

export function SalonAction({
  icon,
  title,
  hint,
  label,
  expanded,
  onPress,
}: {
  icon: 'bag' | 'gift' | 'share';
  title: string;
  hint: string;
  label?: string;
  expanded?: boolean;
  onPress: () => void;
}) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const hintId = useId();
  const lastShare = useRef(-Infinity);
  function press() {
    // A clipboard share can finish before the second tap arrives.
    if (icon === 'share') {
      const now = performance.now();
      if (now - lastShare.current < 300) return;
      lastShare.current = now;
    }
    onPress();
  }

  const description = hint?.trim() || undefined;
  const heading = title?.trim() || label?.trim() || description;
  if (!heading) return null;
  const detail = description === heading ? undefined : description;
  return (
    <Pressable
      role="button"
      accessibilityLabel={label?.trim() || heading}
      accessibilityHint={detail}
      aria-describedby={detail ? hintId : undefined}
      aria-expanded={expanded}
      onPress={press}
      style={[styles.row, icon !== 'bag' && styles.border]}
    >
      {!large && (
        <View aria-hidden style={styles.icon}>
          {icon === 'share' ? (
            <Text style={styles.arrow}>↗</Text>
          ) : (
            <>
              <View style={styles.box} />
              {icon === 'bag' ? (
                <View style={styles.handle} />
              ) : (
                <>
                  <View style={styles.ribbon} />
                  <View style={styles.lid} />
                </>
              )}
            </>
          )}
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.title}>{heading}</Text>
        {detail && (
          <Text nativeID={hintId} style={styles.hint}>
            {detail}
          </Text>
        )}
      </View>
      <Text aria-hidden style={styles.chevron}>
        {expanded ? '⌄' : '›'}
      </Text>
    </Pressable>
  );
}
const sheet = themedStyles(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  border: { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 15, color: colors.ink },
  hint: { fontSize: 13, color: colors.muted },
  icon: {
    height: 34,
    width: 34,
    borderRadius: 10,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  box: {
    width: 14,
    height: 13,
    borderWidth: 1.5,
    borderRadius: 2,
    marginTop: 3,
    borderColor: colors.plain,
  },
  handle: {
    position: 'absolute',
    top: 7,
    width: 8,
    height: 6,
    borderWidth: 1.5,
    borderColor: colors.plain,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    borderBottomWidth: 0,
  },
  ribbon: { position: 'absolute', top: 10, height: 15, width: 1.5, backgroundColor: colors.ink },
  lid: {
    position: 'absolute',
    top: 12,
    width: 17,
    height: 5,
    borderRadius: 1,
    borderWidth: 1.5,
    borderColor: colors.plain,
  },
  arrow: { fontSize: 19, color: colors.ink },
  chevron: { fontSize: 21, color: colors.muted },
}));
