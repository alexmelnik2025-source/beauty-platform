import { chipStyles } from './chipStyles';
import type { ReactNode } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, colors, Heading, Pressable } from '../ui';

export function FilterChip({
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
      onPress={onPress}
      style={[styles.chip, checked && styles.selected]}
    >
      <Text style={[chipStyles.label, { color: checked ? colors.card : colors.ink }]}>{label}</Text>
    </Pressable>
  );
}

export function ClientFiltersSheet({
  title,
  closeLabel,
  onClose,
  children,
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} />
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.title}>
            <Heading>{title}</Heading>
            <Button kind="link" label="×" a11yLabel={closeLabel} onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: colors.card,
    padding: 16,
  },
  title: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  content: { gap: 10, paddingBottom: 16 },
  chip: {
    ...chipStyles.button,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  selected: { backgroundColor: colors.ink, borderColor: colors.ink },
});
