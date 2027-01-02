import { clockText } from '../american';
import { useRef, useState } from 'react';
import { Text, TextInput, useWindowDimensions, View } from 'react-native';
import type { DaySettlement } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { currencySign } from '../money';
import { Button, Card, colors, ErrorText } from '../ui';
import { themedStyles } from '../theme';

export const NOTE_MAX = 300;

function NoteInput({ t, value, set }: { t: Dictionary; value: string; set: (v: string) => void }) {
  return (
    <TextInput
      accessibilityLabel={t.checkout.note}
      value={value}
      onChangeText={set}
      maxLength={NOTE_MAX}
      multiline
      rows={1}
      style={s.input}
    />
  );
}

/** Tip and note side by side; one under the other on a small screen or with large text. */
export function TipAndNote({
  t,
  currency,
  tip,
  setTip,
  badTip,
  note,
  setNote,
}: {
  t: Dictionary;
  currency: string;
  /** undefined: the visit is paid already and only the way of paying is missing. */
  tip?: string;
  setTip: (value: string) => void;
  badTip: boolean;
  note: string;
  setNote: (value: string) => void;
}) {
  const large = useWindowDimensions().fontScale >= 1.3;
  return (
    <View style={s.fields}>
      {tip !== undefined && (
        <View style={[s.tip, large && s.whole]}>
          <Text style={s.label}>{t.checkout.tip}</Text>
          <TextInput
            accessibilityLabel={t.checkout.tip}
            value={tip}
            onChangeText={setTip}
            placeholder={'0 ' + currencySign(currency)}
            placeholderTextColor={colors.muted}
            keyboardType="decimal-pad"
            aria-invalid={badTip}
            style={[s.input, badTip && { borderColor: colors.danger }]}
          />
          {badTip && <ErrorText>! {t.checkout.invalid}</ErrorText>}
        </View>
      )}
      <View style={[s.wide, large && s.whole]}>
        <Text style={s.label}>{t.checkout.note}</Text>
        <NoteInput t={t} value={note} set={setNote} />
      </View>
    </View>
  );
}

const Grey = ({ children }: { children: string }) => (
  <View style={s.grey}>
    <Text style={s.text}>{children}</Text>
  </View>
);

/** The note of a settled visit; with `save` it can be added, changed or removed. */
export function PaymentNote({
  t,
  note,
  save,
  about,
}: {
  t: Dictionary;
  note: string;
  save?: (note: string | null) => Promise<unknown>;
  /** Time and client, so that a screen reader tells one button from another. */
  about: string;
}) {
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  if (draft === undefined || !save) {
    const label = note ? t.checkout.noteEdit : t.checkout.noteAdd;
    return (
      <>
        {!!note && <Grey>{note}</Grey>}
        {save && (
          <Button
            kind="link"
            compact
            label={label}
            a11yLabel={label + ': ' + about}
            onPress={() => setDraft(note)}
          />
        )}
      </>
    );
  }
  async function submit() {
    if (saving.current || draft === undefined || !save) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      if (draft.trim() !== note) await save(draft.trim() || null);
      setDraft((current) => (current === draft ? undefined : current));
    } catch (e) {
      setError(errorText(e, t) || t.error.network);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{t.checkout.note}</Text>
      <NoteInput t={t} value={draft} set={setDraft} />
      {!!error && <ErrorText>{error}</ErrorText>}
      <Button kind="secondary" label={t.checkout.noteSave} busy={busy} onPress={submit} />
    </View>
  );
}

/** "Notes · 2" of a day: when, who, how much and what the staff noted. */
export function DayNotes({
  notes,
  t,
  money,
  staffName,
}: {
  notes: DaySettlement['notes'];
  t: Dictionary;
  money: (amount: number) => string;
  /** With several specialists on the page: whose client it was. */
  staffName?: (id: string) => string | undefined;
}) {
  if (!notes?.length) return null;
  return (
    <>
      <Text role="heading" aria-level={2} style={s.title}>
        {t.accounting.notes + ' · ' + notes.length}
      </Text>
      {notes.map((n) => (
        <Card key={n.visitId}>
          <View style={s.row}>
            <Text style={s.who}>
              {[n.time && clockText(n.time), n.customer || t.day.walkIn].filter(Boolean).join(' ')}
            </Text>
            {Number.isSafeInteger(n.amountGrosze) && (
              <Text style={s.amount}>{money(n.amountGrosze)}</Text>
            )}
          </View>
          {!!staffName?.(n.staffId) && <Text style={s.label}>{staffName(n.staffId)}</Text>}
          <Grey>{n.note}</Grey>
        </Card>
      ))}
    </>
  );
}

const s = themedStyles(() => ({
  // The two fields share a row from about 340 points on, else they stack.
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tip: { flexGrow: 1, flexShrink: 1, flexBasis: 90, gap: 4 },
  wide: { flexGrow: 3, flexShrink: 1, flexBasis: 180, gap: 4 },
  whole: { flexBasis: '100%' },
  label: { fontSize: 13, color: colors.muted },
  input: {
    fontSize: 16,
    padding: 10,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  grey: { padding: 12, borderRadius: 12, backgroundColor: colors.background },
  text: { fontSize: 15, color: colors.ink },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 },
  who: { fontSize: 16, color: colors.ink, flexShrink: 1 },
  amount: { fontSize: 16, fontWeight: '700', color: colors.ink },
}));
