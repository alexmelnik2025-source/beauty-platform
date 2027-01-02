import { chipStyles } from './chipStyles';
import { memo, useRef, useState } from 'react';
import { Platform, Text, useWindowDimensions, View } from 'react-native';
import type { Locale } from '../api';
import { LANGUAGE_NAMES, LOCALES, pickLocale, type Dictionary } from '../i18n';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { themedStyles } from '../theme';

const codes: Record<Locale, string> = {
  pl: 'PL',
  uk: 'UA',
  ru: 'RU',
  en: 'EN',
  lt: 'LT',
  de: 'DE',
  fr: 'FR',
  es: 'ES',
  it: 'IT',
  pt: 'PT',
  lv: 'LV',
  et: 'ET',
  cs: 'CS',
  sk: 'SK',
  nl: 'NL',
  ro: 'RO',
  bg: 'BG',
  hr: 'HR',
  sl: 'SL',
  da: 'DA',
  sv: 'SV',
  fi: 'FI',
  el: 'EL',
  hu: 'HU',
};

export const LanguagePicker = memo(function LanguagePicker({
  t,
  locale: currentLocale,
  onLocale,
  error,
  disabled = false,
}: {
  t: Dictionary;
  locale: Locale;
  onLocale: (locale: Locale) => void;
  error?: string;
  disabled?: boolean;
}) {
  const locale = pickLocale(currentLocale);
  const [open, setOpen] = useState(false);
  const { fontScale } = useWindowDimensions();
  const choiceHandled = useRef(false);
  return (
    <View style={[styles.picker, open && fontScale >= 1.5 && styles.fullWidth]}>
      <Button
        kind="secondary"
        label={`${codes[locale]} ${open ? '▴' : '▾'}`}
        a11yLabel={`${t.language}: ${LANGUAGE_NAMES[locale]}`}
        disabled={disabled}
        compact
        expanded={open}
        onPress={() => {
          if (!open) choiceHandled.current = false;
          setOpen(!open);
        }}
      />
      {error && <ErrorText>{error}</ErrorText>}
      {open ? (
        <View
          style={[styles.options, fontScale >= 1.5 && styles.fullWidth]}
          role="group"
          accessibilityLabel={t.language}
        >
          {LOCALES.map((language) => (
            <Pressable
              key={language}
              accessibilityRole="button"
              accessibilityLabel={`${codes[language]} · ${LANGUAGE_NAMES[language]}`}
              accessibilityLanguage={language}
              {...(Platform.OS === 'web' ? { lang: language } : {})}
              disabled={disabled}
              accessibilityState={{ selected: language === locale, disabled }}
              aria-pressed={language === locale}
              style={[styles.option, language === locale && styles.selected]}
              onPress={() => {
                if (disabled || choiceHandled.current) return;
                choiceHandled.current = true;
                if (language !== locale) onLocale(language);
                setOpen(false);
              }}
            >
              <Text style={styles.name}>
                {codes[language]} · {LANGUAGE_NAMES[language]}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
});

const styles = themedStyles(() => ({
  picker: { alignSelf: 'flex-start', alignItems: 'flex-start', maxWidth: '100%' },
  fullWidth: { width: '100%' },
  options: { gap: 4, maxWidth: '100%' },
  option: {
    ...chipStyles.button,
    padding: 8,
    borderRadius: 12,
  },
  selected: { backgroundColor: colors.soft },
  name: { ...chipStyles.label, fontSize: 16, fontWeight: '600', color: colors.ink },
}));
