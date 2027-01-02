import { useLayoutEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  FlatList,
  Modal,
  Text,
  TextInput,
  View,
} from 'react-native';
import { matching } from '../country';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, Pressable } from '../ui';
import { themedStyles } from '../theme';

export function supplierOptions(suppliers: string[], all: string, query: string) {
  const names = Array.isArray(suppliers)
    ? suppliers.filter((name) => typeof name === 'string' && name.trim())
    : [];
  return matching(
    ['', ...new Set(names)].map((value) => ({
      value,
      label: value || all,
    })),
    query,
  );
}

export function DeliverySupplierPicker({
  t,
  suppliers,
  value,
  disabled,
  onChange,
}: {
  t: Dictionary;
  suppliers: string[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const [picker, setPicker] = useState<{ id: symbol; query: string } | null>(null);
  const active = useRef<symbol | null>(null);
  const id = picker?.id ?? null;
  // Events queued by a dismissed modal must not affect a later opening.
  useLayoutEffect(() => {
    active.current = id;
    return () => {
      active.current = null;
    };
  }, [id]);
  function close() {
    if (!id || active.current !== id) return;
    active.current = null;
    setPicker(null);
  }
  const label = t.products.supplier;
  const summary = label + ': ' + (value || t.products.supplierAll);
  return (
    <View testID="delivery-suppliers" style={styles.field}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={summary}
        accessibilityState={{ expanded: picker !== null, disabled }}
        disabled={disabled}
        onPress={() => {
          if (!disabled && !active.current) setPicker({ id: Symbol(), query: '' });
        }}
        style={styles.trigger}
      >
        <Text style={styles.label}>{summary}</Text>
      </Pressable>
      {picker !== null && (
        <Modal
          visible
          transparent
          animationType="slide"
          accessibilityLabel={label}
          onRequestClose={close}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.overlay}
          >
            <View style={styles.sheet}>
              <View style={styles.header}>
                <Text role="heading" style={styles.title}>
                  {label}
                </Text>
                <Button kind="link" label={t.salon.choiceClose} onPress={close} />
              </View>
              <TextInput
                autoCorrect={false}
                accessibilityLabel={fill(t.salon.choiceSearch, { what: label })}
                placeholder={t.salon.choiceSearchPlaceholder}
                placeholderTextColor={colors.placeholder}
                value={picker.query}
                onChangeText={(text) => {
                  if (active.current === picker.id) setPicker({ ...picker, query: text });
                }}
                style={styles.input}
              />
              <FlatList
                keyboardDismissMode="interactive"
                data={supplierOptions(suppliers, t.products.supplierAll, picker.query)}
                keyExtractor={(item) => item.value}
                accessibilityRole="radiogroup"
                accessibilityLabel={label}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={
                  <Text role="status" accessibilityLiveRegion="polite" style={styles.label}>
                    {t.salon.choiceNone}
                  </Text>
                }
                renderItem={({ item }) => (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityLabel={item.label}
                    accessibilityState={{ checked: value === item.value, disabled }}
                    aria-checked={value === item.value}
                    disabled={disabled}
                    style={styles.option}
                    onPress={() => {
                      if (active.current !== picker.id || disabled) return;
                      close();
                      onChange(item.value);
                    }}
                  >
                    <Text style={styles.label}>
                      {value === item.value ? '✓ ' : ''}
                      {item.label}
                    </Text>
                  </Pressable>
                )}
              />
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  field: { marginTop: 8 },
  trigger: {
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    height: '85%',
    paddingBottom: 32,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: colors.card,
    padding: 16,
    gap: 8,
  },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  title: { flexGrow: 1, maxWidth: '100%', fontSize: 18, fontWeight: '700', color: colors.ink },
  label: { fontSize: 16, color: colors.ink },
  input: {
    minWidth: 0,
    minHeight: 44,
    fontSize: 16,
    color: colors.ink,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
  },
  option: {
    minHeight: 44,
    padding: 10,
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
}));
