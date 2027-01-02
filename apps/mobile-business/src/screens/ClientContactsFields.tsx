import { phoneExample } from '../american';
import { memo, useState } from 'react';
import { chipStyles } from './chipStyles';
import { FormField } from '../formFields';
import { Platform, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { CLIENT_LANGUAGES, type ContactsForm } from '../clientContacts';
import type { Dictionary } from '../i18n';
import { LANGUAGE_NAMES } from '../i18n';
import type { ClientProblem } from '../newVisit';
import { dialForTimeZone } from '../phone';
import { colors, Pressable } from '../ui';
import { themedStyles } from '../theme';

// Browser text autosizing changes the rendered line height without changing fontScale.
// Measure a single line once per screen, not once per list item.
export function useClientLayout(fontSize: number, verticalInsets = 0) {
  const { width, fontScale } = useWindowDimensions();
  const [large, setLarge] = useState(false);
  return {
    stacked: width < 400 && (fontScale >= 1.5 || large),
    measure:
      Platform.OS === 'web'
        ? (event: LayoutChangeEvent) =>
            setLarge(event.nativeEvent.layout.height - verticalInsets > fontSize * 1.8)
        : undefined,
  };
}

/**
 * Tasks 332–333: the client's name, phone, email and the language of their messages — the same
 * fields for a new client ("+ Dodaj klienta") and for "Zmień dane" in the card.
 */
export const ClientContactsFields = memo(function ClientContactsFields(props: {
  t: Dictionary;
  form: ContactsForm;
  onChange: (form: ContactsForm) => void;
  problem: ClientProblem | null;
  disabled?: boolean;
  duplicate?: { field: 'phone' | 'email' };
  timeZone: string;
}) {
  const { t, form, onChange, problem } = props;
  const k = t.clientCard;
  const input = (
    key: 'name' | 'phone' | 'email',
    label: string,
    extra: { placeholder?: string; keyboardType?: 'phone-pad' | 'email-address' },
  ) => (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <FormField
        error={
          props.duplicate?.field === key
            ? key === 'phone'
              ? k.phoneExists
              : k.emailExists
            : problem === key
              ? key === 'name'
                ? k.badName
                : key === 'phone'
                  ? phoneExample(k.badPhone)
                  : k.badEmail
              : undefined
        }
        editable={!props.disabled}
        accessibilityLabel={label}
        placeholder={extra.placeholder}
        placeholderTextColor={colors.placeholder}
        value={form[key]}
        maxLength={key === 'email' ? 254 : 100}
        keyboardType={extra.keyboardType}
        autoCapitalize={key === 'name' ? 'words' : 'none'}
        autoCorrect={false}
        onChangeText={(value) => onChange({ ...form, [key]: value })}
        style={styles.input}
      />
    </View>
  );
  // A language the app does not offer (set elsewhere) stays shown and chosen.
  const { locale } = form;
  const languages: ContactsForm['locale'][] =
    typeof locale === 'string' && locale.trim() && !CLIENT_LANGUAGES.some((code) => code === locale)
      ? [...CLIENT_LANGUAGES, locale]
      : CLIENT_LANGUAGES;
  return (
    <>
      {input('name', k.name, {})}
      {input('phone', k.phone, {
        placeholder: `+${dialForTimeZone(props.timeZone)} 600 100 200`,
        keyboardType: 'phone-pad',
      })}
      {input('email', k.email, { placeholder: t.fieldHints.email, keyboardType: 'email-address' })}
      <View style={styles.field}>
        <Text style={styles.label}>{k.language}</Text>
        <View role="group" accessibilityLabel={k.language} style={styles.row}>
          {languages.map((code) => {
            const on = form.locale === code;
            const name = Object.hasOwn(LANGUAGE_NAMES, code)
              ? LANGUAGE_NAMES[code as keyof typeof LANGUAGE_NAMES]
              : code.toUpperCase();
            return (
              <Pressable
                accessibilityLabel={name}
                disabled={props.disabled}
                key={code}
                accessibilityRole="button"
                aria-pressed={on}
                accessibilityState={{ selected: on, disabled: props.disabled }}
                onPress={() => onChange({ ...form, locale: code })}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipText, on && { color: colors.onAccent }]}>{name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </>
  );
});

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  field: { gap: 4, marginBottom: 10 },
  label: { fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  chip: {
    ...chipStyles.button,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { ...chipStyles.label, fontSize: 15, color: colors.ink },
}));
