import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { Locale } from '../api';
import type { Dictionary } from '../i18n';
import { languageNames } from '../languageNames';
import { findLanguages, SPOKEN, type SpokenLanguage } from '../profile';
import { Button, colors, Pressable } from '../ui';
import { themedStyles } from '../theme';

const COMMON: readonly SpokenLanguage[] = ['pl', 'uk', 'ru', 'be', 'en'];

/** The languages of one specialist: the usual and the chosen ones first, the rest by search. */
export function LanguageChecklist(props: {
  t: Dictionary;
  locale: Locale;
  saved: readonly SpokenLanguage[];
  chosen: readonly SpokenLanguage[];
  disabled: boolean;
  /** Why the last save failed, for a screen reader. */
  error?: string;
  describedBy?: string;
  onToggle: (code: SpokenLanguage) => void;
}) {
  const w = props.t.settings.languages;
  const [typed, setTyped] = useState('');
  const [all, setAll] = useState(false);
  const shown = typed.trim()
    ? findLanguages(typed, props.locale)
    : all
      ? SPOKEN
      : SPOKEN.filter(
          ({ code }) =>
            COMMON.includes(code) || props.saved.includes(code) || props.chosen.includes(code),
        );
  return (
    <>
      <TextInput
        accessibilityLabel={w.search}
        placeholder={w.search}
        placeholderTextColor={colors.placeholder}
        autoCorrect={false}
        value={typed}
        onChangeText={setTyped}
        style={styles.search}
      />
      {shown.map(({ code, name, flag }) => {
        const on = props.chosen.includes(code);
        return (
          <Pressable
            key={code}
            accessibilityRole="checkbox"
            accessibilityLabel={name}
            accessibilityHint={props.error || undefined}
            disabled={props.disabled}
            accessibilityState={{ checked: on, disabled: props.disabled }}
            aria-checked={on}
            aria-invalid={!!props.error}
            aria-describedby={props.describedBy}
            onPress={() => props.onToggle(code)}
            style={[styles.option, on && styles.on]}
          >
            <Text aria-hidden style={[{ color: colors.text }, styles.flag]}>
              {flag}
            </Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.name}>{name}</Text>
              {languageNames[props.locale][code] === name ? null : (
                <Text style={styles.small}>{languageNames[props.locale][code]}</Text>
              )}
            </View>
            <Text style={styles.name}>{on ? '✓' : ''}</Text>
          </Pressable>
        );
      })}
      {shown.length ? null : (
        <Text role="status" style={styles.small}>
          {w.none}
        </Text>
      )}
      {all || typed.trim() ? null : (
        <Button kind="link" label={w.all} onPress={() => setAll(true)} />
      )}
    </>
  );
}

const styles = themedStyles(() => ({
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    borderColor: colors.line,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  on: { borderWidth: 2, borderColor: colors.accent },
  flag: { fontSize: 22 },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink },
  small: { fontSize: 13, color: colors.muted },
}));
