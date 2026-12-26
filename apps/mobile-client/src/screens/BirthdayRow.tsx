import { memo, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ClientApi, Locale } from '../api';
import { birthdayFields, birthdayFromFields, birthdayText } from '../birthday';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, ErrorText, FieldInput, Pressable, colors } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { birthdayWords } from './birthdayWords';
import { wrapText } from './profile/text';
import { useLargeText } from './useLargeText';

/**
 * "Mój dzień urodzin" (owner 26.12.2026): one row in "Moje bonusy", for all salons — the client
 * types the day and the month (no year); the server writes it to the client's salon cards.
 */
export const BirthdayRow = memo(function BirthdayRow(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  /** The date known when the client signed in; the row reads the current one itself. */
  initial?: string | null;
}) {
  const { api, t, locale } = props;
  const words = birthdayWords[locale];
  const large = useLargeText();
  const [birthday, setBirthday] = useState<string | null>(props.initial ?? null);
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState(() => birthdayFields(props.initial));
  const [problem, setProblem] = useState<'day' | 'month' | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const touched = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    // Another phone, or a visit to this screen earlier, may have changed it since sign-in.
    api.me().then(
      (person) => {
        if (!alive.current || touched.current) return;
        setBirthday(person.birthday ?? null);
        setFields(birthdayFields(person.birthday));
      },
      () => undefined,
    );
    return () => {
      alive.current = false;
    };
  }, [api]);

  function edit(field: 'day' | 'month', value: string) {
    if (busy) return;
    touched.current = true;
    setFields((previous) => ({ ...previous, [field]: value.replace(/\D/g, '').slice(0, 2) }));
    if (problem === field) setProblem(null);
    setError('');
  }

  async function write(next: string | null) {
    touched.current = true;
    setBusy(next === null ? 'remove' : 'save');
    setError('');
    setInfo('');
    try {
      const person = await withNetworkTimeout(api.setBirthday(next));
      if (!alive.current) return;
      setBirthday(person.birthday ?? null);
      setFields(birthdayFields(person.birthday));
      setOpen(false);
      setInfo(next === null ? words.removed : words.saved);
    } catch (e) {
      if (alive.current) setError(errorText(e, t) || t.error.network);
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  function save() {
    const checked = birthdayFromFields(fields.day, fields.month);
    if ('problem' in checked) {
      setProblem(checked.problem);
      return;
    }
    void write(checked.birthday);
  }

  const date = birthdayText(birthday, locale);
  const summary = date ? fill(words.set, { date }) : words.empty;
  return (
    <View role="region" aria-label={words.title}>
      <Card>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${words.title}: ${summary}`}
          accessibilityState={{ expanded: open }}
          aria-expanded={open}
          onPress={() => {
            if (busy) return;
            setInfo('');
            setError('');
            setProblem(null);
            if (open) setFields(birthdayFields(birthday));
            setOpen(!open);
          }}
          style={styles.row}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.title}>{words.title}</Text>
            <Text style={styles.muted}>{summary}</Text>
          </View>
          <Text aria-hidden style={styles.chevron}>
            {open ? '⌄' : '›'}
          </Text>
        </Pressable>
        {info && !open ? (
          <Text role="status" style={styles.info}>
            {info}
          </Text>
        ) : null}
        {open ? (
          <View style={{ gap: 12, marginTop: 8 }}>
            <Text style={styles.muted}>{words.hint}</Text>
            <View style={large ? { gap: 12 } : { flexDirection: 'row', gap: 12 }}>
              {(['day', 'month'] as const).map((field) => (
                <View key={field} style={large ? { gap: 4 } : { flex: 1, minWidth: 0, gap: 4 }}>
                  <Text aria-hidden style={styles.label}>
                    {words[field]}
                  </Text>
                  <FieldInput
                    accessibilityLabel={words[field]}
                    value={fields[field]}
                    onChangeText={(value) => edit(field, value)}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    maxLength={2}
                    editable={!busy}
                    error={
                      problem === field
                        ? field === 'day'
                          ? words.badDay
                          : words.badMonth
                        : undefined
                    }
                    style={styles.input}
                  />
                </View>
              ))}
            </View>
            {error ? <ErrorText>{error}</ErrorText> : null}
            <Button
              label={words.save}
              busy={busy === 'save'}
              disabled={busy === 'remove'}
              onPress={save}
            />
            {birthday ? (
              <Button
                kind="link"
                label={words.remove}
                busy={busy === 'remove'}
                disabled={busy === 'save'}
                onPress={() => void write(null)}
              />
            ) : null}
          </View>
        ) : null}
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  title: { ...wrapText, fontSize: 17, fontWeight: '700', color: colors.ink },
  muted: { ...wrapText, color: colors.muted, fontSize: 14, lineHeight: 20 },
  label: { ...wrapText, fontSize: 13, fontWeight: '700', color: colors.muted },
  info: { ...wrapText, color: colors.success, fontSize: 14, marginTop: 4 },
  chevron: { fontSize: 21, color: colors.muted },
  input: {
    minHeight: 44,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 17,
    color: colors.ink,
  },
});
