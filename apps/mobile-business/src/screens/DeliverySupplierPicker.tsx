import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  FlatList,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { matching } from '../country';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, Pressable } from '../ui';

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
  const [query, setQuery] = useState<string | null>(null);
  const open = useRef(false);
  function close() {
    open.current = false;
    setQuery(null);
  }
  const label = t.products.supplier;
  const summary = label + ': ' + (value || t.products.supplierAll);
  return (
    <View testID="delivery-suppliers" style={styles.field}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={summary}
        accessibilityState={{ expanded: query !== null, disabled }}
        disabled={disabled}
        onPress={() => {
          open.current = true;
          setQuery('');
        }}
        style={styles.trigger}
      >
        <Text style={styles.label}>{summary}</Text>
      </Pressable>
      {query !== null && (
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
                value={query}
                onChangeText={(text) => {
                  if (open.current) setQuery(text);
                }}
                style={styles.input}
              />
              <FlatList
                keyboardDismissMode="interactive"
                data={supplierOptions(suppliers, t.products.supplierAll, query)}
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
                      if (!open.current || disabled) return;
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

const styles = StyleSheet.create({
  field: { marginTop: 8 },
  trigger: {
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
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
});
