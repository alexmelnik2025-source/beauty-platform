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
  staff,
  editable,
  onSave,
  t,
}: {
  staff: Specialist;
  editable: boolean;
  onSave: (languages: SpokenLanguage[]) => Promise<void>;
  t: Dictionary;
}) {
  const saved = staff.languages ?? [];
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState<LanguageEdits>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const chosen = selectedLanguages(saved, edits);
  const names = SPOKEN.filter(({ code }) => saved.includes(code)).map(({ name }) => name);
  const label = t.team.languages + ': ' + (names.join(', ') || t.profile.none);

  async function save() {
    if (!editable || writing.current || !languagesChanged(saved, chosen)) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave(chosen);
      setEdits({});
      setOpen(false);
    } catch (e) {
      setError(errorText(e, t));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  if (!editable) return <Text style={{ color: colors.muted }}>{label}</Text>;
  return (
    <View style={styles.field}>
      <Button
        kind="link"
        label={label}
        a11yLabel={staff.displayName + ' · ' + label}
        expanded={open}
        disabled={busy}
        onPress={() => setOpen(!open)}
      />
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
