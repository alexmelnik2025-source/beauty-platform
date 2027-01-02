import { memo, useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { setRequestLocale, type Locale } from './api';
import { formFailure, validationField } from './errors';
import { FieldGroup, FormFeedback } from './FormFeedback';
import { DICTIONARIES, LANGUAGE_NAMES, LOCALES } from './i18n';
import { Button, colors, Pressable } from './ui';
import { themedStyles, useTheme } from './theme';

function languageCode(locale: Locale) {
  return locale === 'uk' ? 'UA' : locale.toUpperCase();
}

export function needsLanguageSave(chosen: Locale, displayed: Locale, saved: Locale | null) {
  return chosen !== displayed || chosen !== saved;
}

/** Each language named in itself; the chosen one is underlined. */
export const LanguageRow = memo(function LanguageRow(props: {
  label: string;
  renderTrigger?: (trigger: {
    open: boolean;
    busy: boolean;
    toggle: () => void;
    value: string;
  }) => React.ReactNode;
  locale: Locale;
  onLocale: (locale: Locale) => void | Promise<void>;
}) {
  useTheme();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown; locale: Locale } | null>(null);

  const saving = useRef(false);
  const lastSaved = useRef<Locale | null>(null);
  useEffect(() => {
    // The language can also change in another mounted picker.
    if (props.locale !== lastSaved.current) lastSaved.current = null;
  }, [props.locale]);

  async function choose(locale: Locale) {
    if (saving.current) return;
    setOpen(false);
    // The parent changes the interface before the PATCH succeeds. Only skip a confirmed save.
    if (!needsLanguageSave(locale, props.locale, lastSaved.current)) return;
    saving.current = true;
    lastSaved.current = null;
    setBusy(true);
    setInvalid(false);
    setFailure(null);
    try {
      setRequestLocale(locale);
      await props.onLocale(locale);
      lastSaved.current = locale;
    } catch (error) {
      if (validationField(error, ['locale'])) setInvalid(true);
      else setFailure({ cause: error, locale });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const pickerLabel = props.label.trim() || DICTIONARIES[props.locale].language;
  const value = props.locale === 'uk' ? 'UA · ' + LANGUAGE_NAMES.uk : LANGUAGE_NAMES[props.locale];
  return (
    <View
      style={
        props.renderTrigger
          ? undefined
          : { alignSelf: 'flex-start', maxWidth: '100%', marginTop: 12 }
      }
    >
      <FieldGroup error={invalid ? DICTIONARIES[props.locale].badLanguage : undefined}>
        {props.renderTrigger ? (
          props.renderTrigger({
            open,
            busy,
            toggle: () => setOpen(!open),
            value,
          })
        ) : (
          <Button
            kind="link"
            label={`${languageCode(props.locale)} ${open ? '▴' : '▾'}`}
            a11yLabel={Platform.OS === 'web' ? pickerLabel : `${pickerLabel}: ${value}`}
            expanded={open}
            disabled={busy}
            onPress={() => setOpen(!open)}
          />
        )}
        {open ? (
          <View role="group" style={styles.languages} accessibilityLabel={pickerLabel}>
            {LOCALES.map((l) => {
              const label = l === 'uk' ? `UA · ${LANGUAGE_NAMES[l]}` : LANGUAGE_NAMES[l];
              const selected = l === props.locale;
              return (
                <Pressable
                  key={l}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityLanguage={l}
                  {...(Platform.OS === 'web' ? { lang: l } : {})}
                  accessibilityState={{ selected }}
                  aria-pressed={selected}
                  onPress={() => void choose(l)}
                  style={styles.languageButton}
                >
                  <Text style={[styles.language, selected && styles.languageActive]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </FieldGroup>
      <FormFeedback
        failure={
          failure &&
          formFailure(failure.cause, DICTIONARIES[props.locale], () => void choose(failure.locale))
        }
        retryLabel={DICTIONARIES[props.locale].retry}
        busy={busy}
      />
    </View>
  );
});

const styles = themedStyles(() => ({
  languages: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  languageButton: { justifyContent: 'center', paddingHorizontal: 4, maxWidth: '100%' },
  language: { flexShrink: 1, color: colors.muted, fontSize: 14 },
  languageActive: { color: colors.ink, fontWeight: '700', textDecorationLine: 'underline' },
}));
