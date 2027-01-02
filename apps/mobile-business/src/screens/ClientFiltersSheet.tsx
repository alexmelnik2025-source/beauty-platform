import { chipStyles } from './chipStyles';
import { memo, useRef, type ReactNode } from 'react';
import { Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, colors, Heading, Pressable } from '../ui';
import { themedStyles } from '../theme';

export const FilterChip = memo(function FilterChip({
  label,
  accessibilityLabel,
  hint,
  checked,
  onPress,
  role = 'switch',
}: {
  label: string;
  accessibilityLabel?: string;
  hint?: string;
  checked: boolean;
  onPress: () => void;
  role?: 'switch' | 'radio' | 'button';
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={hint}
      accessibilityState={role === 'button' ? undefined : { checked }}
      aria-checked={role === 'button' ? undefined : checked}
      onPress={onPress}
      style={[styles.chip, checked && styles.selected]}
    >
      <Text style={[chipStyles.label, { color: checked ? colors.onAccent : colors.ink }]}>
        {label}
      </Text>
    </Pressable>
  );
});

export function ClientFiltersSheet({
  title,
  hideTitle = false,
  testID,
  reducedMotion = false,
  onShow,
  closeLabel,
  onClose,
  children,
}: {
  title: ReactNode;
  /** Only spoken: the sheet starts with its own controls and closes by a swipe or outside it. */
  hideTitle?: boolean;
  testID?: string;
  reducedMotion?: boolean;
  onShow?: () => void;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const swipe = useRef<{ x: number; y: number } | null>(null);
  return (
    <Modal
      transparent
      accessibilityLabel={typeof title === 'string' ? title : undefined}
      animationType={reducedMotion ? 'none' : 'slide'}
      onRequestClose={onClose}
      onShow={onShow}
    >
      <View style={styles.overlay}>
        {Platform.OS === 'web' ? (
          // The web modal focuses the first focusable descendant, even with tabIndex=-1.
          <View aria-hidden style={StyleSheet.absoluteFill} {...{ onClick: onClose }} />
        ) : (
          <Pressable
            accessible={false}
            focusable={false}
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
        )}
        <View
          testID={testID}
          style={styles.sheet}
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
        >
          <View
            style={styles.dragArea}
            onTouchStart={({ nativeEvent }) => {
              const touch = nativeEvent.touches[0];
              swipe.current =
                touch && nativeEvent.touches.length === 1
                  ? { x: touch.pageX, y: touch.pageY }
                  : null;
            }}
            onTouchCancel={() => {
              swipe.current = null;
            }}
            onTouchEnd={({ nativeEvent }) => {
              const start = swipe.current;
              swipe.current = null;
              if (nativeEvent.touches.length > 0) return;
              const touch = nativeEvent.changedTouches[0];
              if (!touch || !start) return;
              const dy = touch.pageY - start.y;
              if (dy >= 48 && dy > Math.abs(touch.pageX - start.x) * 1.5) onClose();
            }}
          >
            <View style={styles.handle} />
            {!hideTitle && (
              <View style={styles.title}>
                {typeof title === 'string' ? (
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Heading>{title}</Heading>
                  </View>
                ) : (
                  title
                )}
                <Button kind="link" label="×" a11yLabel={closeLabel} onPress={onClose} />
              </View>
            )}
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={hideTitle && styles.wide}
            contentContainerStyle={[styles.content, hideTitle && styles.wideContent]}
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  dragArea: {
    ...(Platform.OS === 'web' && { touchAction: 'none' }),
    paddingTop: 8,
    marginTop: -12,
  },
  handle: {
    width: 38,
    height: 4,
    alignSelf: 'center',
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: 6,
  },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: colors.card,
    padding: 16,
  },
  title: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  content: { gap: 10, paddingBottom: 16 },
  // To the edges of the sheet: a calendar needs the whole width of a small phone.
  wide: { marginHorizontal: -16 },
  wideContent: { paddingHorizontal: 16 },
  chip: {
    ...chipStyles.button,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  selected: { backgroundColor: colors.accent, borderColor: colors.accent },
}));
