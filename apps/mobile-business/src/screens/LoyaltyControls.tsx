import { memo, createContext, useContext, useId, useRef, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { FormScrollView } from '../FormScrollView';
import { BusinessNetworkContext, Button, colors, ErrorText, Pressable } from '../ui';
import { useInlineError } from './SalonDraft';
import { themedStyles } from '../theme';

export const LoyaltyCloseLabel = createContext<string | undefined>(undefined);

// A modal covers the banner, so its save error must stay inside the sheet.
export function LoyaltySaveError({
  message,
  offline,
  inSheet,
}: {
  message: string;
  offline: string;
  inSheet?: boolean;
}) {
  const inlineError = useInlineError(useContext(BusinessNetworkContext), offline);
  if (!inSheet && !inlineError(message)) return null;
  return message === offline ? (
    <Text style={{ color: colors.danger, fontSize: 15 }}>{message}</Text>
  ) : (
    <ErrorText>{message}</ErrorText>
  );
}

export function LoyaltySheet({
  title,
  cancel,
  close,
  children,
  footer,
}: {
  title: string;
  cancel: string;
  close: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const closeLabel = useContext(LoyaltyCloseLabel);
  const start = useRef<{ x: number; y: number } | null>(null);
  return (
    <Modal transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <Pressable accessible={false} onPress={close} style={StyleSheet.absoluteFill} />
        <View style={styles.sheet} accessibilityViewIsModal onAccessibilityEscape={close}>
          <View
            style={styles.dragArea}
            onTouchStart={({ nativeEvent: { touches } }) => {
              const touch = touches[0];
              start.current =
                touches.length === 1 && touch ? { x: touch.pageX, y: touch.pageY } : null;
            }}
            onTouchCancel={() => {
              start.current = null;
            }}
            onTouchEnd={({ nativeEvent: { changedTouches } }) => {
              const from = start.current;
              start.current = null;
              const touch = changedTouches[0];
              if (!from || !touch) return;
              const dy = touch.pageY - from.y;
              if (dy >= 48 && dy > Math.abs(touch.pageX - from.x) * 1.5) close();
            }}
          >
            <View style={styles.handle} />
            <View style={styles.row}>
              <Text role="heading" style={[styles.section, styles.flex]}>
                {title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={closeLabel ?? cancel}
                onPress={close}
                style={styles.close}
              >
                <Text style={styles.section}>×</Text>
              </Pressable>
            </View>
          </View>
          <FormScrollView contentContainerStyle={{ gap: 10 }}>{children}</FormScrollView>
          {footer}
          {closeLabel && <Button kind="link" label={cancel} onPress={close} />}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Choice({
  label,
  accessibilityLabel = label,
  checked,
  select,
  hint,
  role = 'checkbox',
  disabled,
}: {
  label: string;
  accessibilityLabel?: string;
  checked: boolean;
  select: () => void;
  hint?: string;
  role?: 'checkbox' | 'switch';
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      aria-checked={checked}
      accessibilityHint={hint}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={select}
      style={[styles.row, styles.line]}
    >
      <View style={[styles.box, checked && styles.black]}>
        <Text style={styles.white}>{checked ? '✓' : ''}</Text>
      </View>
      <Text style={[styles.text, styles.flex]}>{label}</Text>
      {hint && <Text style={styles.muted}>{hint}</Text>}
    </Pressable>
  );
}

export function Segments({
  labels,
  second,
  select,
  disabled,
}: {
  labels: [string, string];
  second: boolean;
  select: (second: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.track}>
      {labels.map((label, i) => {
        const selected = second === (i === 1);
        return (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected, disabled }}
            aria-pressed={selected}
            disabled={disabled}
            onPress={() => select(i === 1)}
            style={[styles.segment, selected && { backgroundColor: colors.card }]}
          >
            <Text
              style={[
                styles.bold,
                { textAlign: 'center', color: selected ? colors.ink : colors.muted },
              ]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Setting({
  label,
  value,
  onPress,
}: {
  label: string;
  value: string;
  onPress: () => void;
}) {
  const id = useId();
  const description = Platform.OS === 'web' && value ? id : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={{ text: value }}
      aria-describedby={description}
      onPress={onPress}
      style={[styles.row, styles.wrap, styles.line]}
    >
      <Text style={[styles.text, { flexBasis: 105, flexGrow: 1 }]}>{label}</Text>
      <View style={[styles.row, { maxWidth: '100%', marginStart: 'auto' }]}>
        <Text
          nativeID={description}
          style={[styles.bold, { flexShrink: 1, textAlign: 'right', paddingStart: 2 }]}
        >
          {value}
        </Text>
        <Text style={styles.muted}>›</Text>
      </View>
    </Pressable>
  );
}

export function AddButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={styles.add}
    >
      <Text style={[styles.bold, { textAlign: 'center' }]}>{label}</Text>
    </Pressable>
  );
}

export const styles = themedStyles(() => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    maxHeight: '92%',
    padding: 18,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 9,
  },
  dragArea: { gap: 8, ...(Platform.OS === 'web' && { touchAction: 'none' }) },
  close: { minWidth: 46, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 3,
    alignSelf: 'center',
    backgroundColor: colors.line,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  wrap: { flexWrap: 'wrap' },
  details: { flexBasis: 140, flexGrow: 1, minWidth: 0 },
  flex: { flex: 1, minWidth: 0 },
  line: {
    minHeight: 44,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    paddingVertical: 10,
  },
  box: {
    minWidth: 24,
    minHeight: 24,
    borderWidth: 1,
    borderRadius: 6,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  black: { backgroundColor: colors.accent, borderColor: colors.accent },
  white: { color: colors.onAccent },
  section: { paddingEnd: 8, fontSize: 20, fontWeight: '800', color: colors.ink },
  caption: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
    marginTop: 8,
  },
  bold: { fontSize: 15, fontWeight: '700', color: colors.ink },
  text: { fontSize: 15, color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  input: {
    minHeight: 44,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
  example: {
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.loyaltyPanel,
    padding: 12,
    borderRadius: 12,
  },
  track: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: colors.soft,
    padding: 3,
    borderRadius: 12,
  },
  segment: {
    minHeight: 44,
    flexGrow: 1,
    minWidth: 120,
    maxWidth: '100%',
    justifyContent: 'center',
    padding: 5,
    borderRadius: 9,
  },
  add: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.loyaltyBorder,
    borderStyle: 'dashed',
    justifyContent: 'center',
    padding: 14,
  },
  badge: {
    minWidth: 52,
    minHeight: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 7,
    backgroundColor: colors.soft,
  },
  rate: { fontSize: 18, fontWeight: '800', color: colors.ink },
  pill: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 20,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  info: { color: colors.success, fontSize: 15 },
}));

export const CatalogChoice = memo(function CatalogChoice({
  id,
  toggle,
  ...choice
}: {
  id: string;
  toggle: (id: string) => void;
  label: string;
  checked: boolean;
  disabled?: boolean;
  hint?: string;
}) {
  return <Choice {...choice} select={() => toggle(id)} />;
});
