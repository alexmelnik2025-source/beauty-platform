import type { Locale } from '../api';
import { staffLanguageCodes } from '../staffLanguageCodes';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Dictionary } from '../i18n';
import { errorText } from '../errors';
import {
  languagesChanged,
  selectedLanguages,
  SPOKEN,
  toggleLanguageEdit,
  type LanguageEdits,
  type SpokenLanguage,
} from '../profile';
import type { Specialist } from '../team';
import { Button, colors, Pressable } from '../ui';

export function StaffLanguagesField({
  locale,
  staff,
  onSave,
  t,
}: {
  locale: Locale;
  staff: Specialist;
  onSave?: (languages: SpokenLanguage[]) => Promise<void>;
  t: Dictionary;
}) {
  const saved = selectedLanguages(Array.isArray(staff.languages) ? staff.languages : [], {});
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState<LanguageEdits>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const chosen = selectedLanguages(saved, edits);
  const summary = staffLanguageCodes(saved, locale);
  async function save() {
    if (!onSave || writing.current || !languagesChanged(saved, chosen)) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave(chosen);
      setEdits({});
      setOpen(false);
    } catch (e) {
      setError(errorText(e, t) || t.offline.title);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const codes = summary && (
    <Text accessibilityLabel={summary.label} style={styles.codes}>
      {summary.text}
    </Text>
  );
  if (!onSave) return codes;
  return (
    <View style={styles.field}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          staff.displayName + ' · ' + t.team.languages + (summary ? ' · ' + summary.label : '')
        }
        aria-expanded={open}
        accessibilityState={{ expanded: open, disabled: busy }}
        disabled={busy}
        style={styles.toggle}
        onPress={() => setOpen(!open)}
      >
        <Text style={{ flexGrow: 1, flexShrink: 1, color: colors.ink, fontSize: 16 }}>
          {t.team.languages}
        </Text>
        {codes ?? <Text style={styles.codes}>—</Text>}
        <Text aria-hidden style={[styles.codes, { flexShrink: 0 }]}>
          {open ? '▾' : '›'}
        </Text>
      </Pressable>
      {open && (
        <View
          role="group"
          accessibilityLabel={t.team.languages}
          style={[styles.field, !!error && styles.invalid]}
        >
          {SPOKEN.map(({ code, name }) => {
            const checked = chosen.includes(code);
            return (
              <Pressable
                key={code}
                accessibilityRole="checkbox"
                accessibilityLabel={name}
                aria-checked={checked}
                accessibilityState={{ checked, disabled: busy }}
                disabled={busy}
                style={[styles.option, checked && styles.selected]}
                onPress={() => {
                  setError('');
                  setEdits((current) => toggleLanguageEdit(saved, current, code));
                }}
              >
                <Text style={styles.name}>{name}</Text>
                <Text>{checked ? '✓' : ''}</Text>
              </Pressable>
            );
          })}
          {!!error && (
            <Text role="alert" style={{ color: colors.danger }}>
              ! {error}
            </Text>
          )}
          <Button
            label={t.profile.save}
            busy={busy}
            disabled={!languagesChanged(saved, chosen)}
            onPress={() => void save()}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  codes: { textAlign: 'left', color: colors.ink, fontWeight: '600', fontSize: 15, flexShrink: 1 },
  toggle: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    minWidth: 44,
  },
  field: { gap: 8 },
  invalid: { borderWidth: 1, borderColor: colors.danger, padding: 4, borderRadius: 12 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    borderColor: colors.line,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
  },
  selected: { borderWidth: 2, borderColor: colors.accent },
  name: { color: colors.ink, fontWeight: '600', fontSize: 16, flex: 1 },
});
