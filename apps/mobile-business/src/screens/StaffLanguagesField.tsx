import type { Locale } from '../api';
import { staffLanguageCodes } from '../staffLanguageCodes';
import { useId, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { Dictionary } from '../i18n';
import { errorText } from '../errors';
import {
  languagesChanged,
  selectedLanguages,
  toggleLanguageEdit,
  type LanguageEdits,
  type SpokenLanguage,
} from '../profile';
import type { Specialist } from '../team';
import { Button, colors, Pressable } from '../ui';
import { LanguageChecklist } from './LanguageChecklist';
import { themedStyles } from '../theme';

type StaffLanguagesProps = {
  locale: Locale;
  staff: Specialist;
  onSave?: (languages: SpokenLanguage[]) => Promise<void>;
  t: Dictionary;
};

export function StaffLanguagesField(props: StaffLanguagesProps) {
  return <LanguageEditor key={props.staff.id} {...props} />;
}

function LanguageEditor({ locale, staff, onSave, t }: StaffLanguagesProps) {
  const saved = selectedLanguages(Array.isArray(staff.languages) ? staff.languages : [], {});
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState<LanguageEdits>({});
  const errorId = useId();
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure && (errorText(failure.cause, t) || t.offline.title);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const chosen = selectedLanguages(saved, edits);
  const summary = staffLanguageCodes(saved, locale);
  async function save() {
    if (!onSave || writing.current || !languagesChanged(saved, chosen)) return;
    writing.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await onSave(chosen);
      setEdits({});
      setOpen(false);
    } catch (e) {
      setFailure({ cause: e });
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
        accessibilityLabel={[staff.displayName?.trim(), t.team.languages, summary?.label]
          .filter(Boolean)
          .join(' · ')}
        aria-expanded={open}
        accessibilityState={{ expanded: open, disabled: busy }}
        disabled={busy}
        style={styles.toggle}
        onPress={() => {
          if (!writing.current) setOpen(!open);
        }}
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
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          accessibilityLabel={t.team.languages}
          style={[styles.field, !!error && styles.invalid]}
        >
          <LanguageChecklist
            t={t}
            locale={locale}
            saved={saved}
            chosen={chosen}
            disabled={busy}
            error={error || undefined}
            onToggle={(code) => {
              if (writing.current) return;
              setFailure(null);
              setEdits((current) => toggleLanguageEdit(saved, current, code));
            }}
          />
          {!!error && (
            <Text
              nativeID={errorId}
              role="alert"
              accessibilityLiveRegion="assertive"
              style={{ color: colors.danger }}
            >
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

const styles = themedStyles(() => ({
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
}));
