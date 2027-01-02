import { clockText } from '../american';
import { useRef, useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { CalendarTimePicker, TimeWheels } from '../CalendarTimePicker';
import type { Dictionary } from '../i18n';
import { colors, Pressable } from '../ui';
import { themedStyles } from '../theme';

export function BlockSheet({
  children,
  close,
  closeLabel,
  busy,
}: {
  children: ReactNode;
  close: () => void;
  closeLabel: string;
  busy: boolean;
}) {
  function requestClose() {
    if (!busy) close();
  }
  // Keep the gesture off the scroll view and the two time wheels.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={requestClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          disabled={busy}
          onPress={requestClose}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.sheet} onAccessibilityEscape={requestClose}>
          <View
            testID="block-handle"
            onTouchStart={({ nativeEvent }) => {
              const [point] = nativeEvent.touches;
              swipe.current =
                point && nativeEvent.touches.length === 1
                  ? { x: point.pageX, y: point.pageY }
                  : null;
            }}
            onTouchCancel={() => {
              swipe.current = null;
            }}
            onTouchEnd={({ nativeEvent }) => {
              const start = swipe.current;
              swipe.current = null;
              const [point] = nativeEvent.changedTouches;
              if (!start || !point) return;
              const dy = point.pageY - start.y;
              if (dy >= 44 && dy > Math.abs(point.pageX - start.x)) requestClose();
            }}
            style={styles.handle}
          >
            <View style={styles.bar} />
          </View>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function BlockTimes({
  t,
  step,
  disabled,
  from,
  to,
  start,
  end,
}: {
  t: Dictionary;
  step: number;
  disabled: boolean;
  from: string;
  to: string;
  start: (value: string) => void;
  end: (value: string) => void;
}) {
  const [open, setOpen] = useState<'start' | 'end' | null>(null);
  const { width, fontScale } = useWindowDimensions();
  const fields = {
    start: { value: from, label: t.touch.start, onChange: start },
    end: { value: to, label: t.touch.end, onChange: end, end: true },
  };
  function field(key: keyof typeof fields) {
    const { label, value } = fields[key];
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + ' · ' + clockText(value)}
        accessibilityState={{ expanded: !disabled && open === key, disabled }}
        disabled={disabled}
        onPress={() => setOpen(open === key ? null : key)}
        style={[styles.field, open === key && styles.active]}
      >
        <Text style={styles.time}>{clockText(value)}</Text>
      </Pressable>
    );
  }
  return (
    <>
      <View style={[styles.times, width < 270 * fontScale && styles.stacked]}>
        {field('start')}
        <Text style={styles.dash}>–</Text>
        {field('end')}
      </View>
      {open &&
        !disabled &&
        (Platform.OS === 'web' && width >= 700 ? (
          <CalendarTimePicker t={t} step={step} disabled={disabled} {...fields[open]} />
        ) : (
          <TimeWheels key={open} t={t} step={step} {...fields[open]} />
        ))}
    </>
  );
}

const styles = themedStyles(() => ({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '90%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingBottom: 12,
  },
  handle: {
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' && { touchAction: 'none' }),
  },
  bar: { height: 4, width: 40, borderRadius: 2, backgroundColor: colors.line },
  times: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 2 },
  field: {
    flexGrow: 1,
    maxWidth: '100%',
    minHeight: 76,
    justifyContent: 'center',
    backgroundColor: colors.background,
    borderRadius: 16,
    paddingVertical: 8,
  },
  active: { borderWidth: 1, borderColor: colors.accent },
  time: {
    fontSize: 32,
    textAlign: 'center',
    fontWeight: '700',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  dash: { color: colors.muted, fontSize: 20, textAlign: 'center' },
}));
