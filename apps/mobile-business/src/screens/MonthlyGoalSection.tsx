import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { analysisAmount, GOAL_MAX, GOAL_MIN, goalView, parseGoal } from '../analysis';
import { ApiError, type Locale, type MonthlyGoal, type MyAnalysis } from '../api';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { fill, type Dictionary } from '../i18n';
import { tipInput as amountInput } from '../tip';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { themedStyles } from '../theme';

function validGoal(goal: MonthlyGoal | undefined) {
  if (!goal || !Number.isSafeInteger(goal.version) || goal.version < 0) return false;
  const amount = goal.amountGrosze;
  return (
    amount === null || (Number.isSafeInteger(amount) && amount >= GOAL_MIN && amount <= GOAL_MAX)
  );
}

/**
 * «Цель на месяц» (owner 26.12.2026): the specialist sets it for themselves and it holds until
 * they change it. Whoever opens someone else's analysis only reads it.
 */
export function MonthlyGoalSection({
  data,
  t,
  locale,
  save,
  reload,
  onChange,
}: {
  data: MyAnalysis;
  t: Dictionary;
  locale: Locale;
  save: (goal: MonthlyGoal) => Promise<MonthlyGoal>;
  reload: () => Promise<MyAnalysis>;
  onChange: (data: MyAnalysis) => void;
}) {
  const w = t.analysis.goal;
  /** What is typed; null = the form is closed. */
  const [text, setText] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function write(amountGrosze: number | null) {
    // The keyboard and both buttons can submit before busy reaches the controls.
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    setInvalid(0);
    try {
      const saved = await save({ amountGrosze, version: data.goal.version });
      if (!alive.current) return;
      if (
        !validGoal(saved) ||
        saved.amountGrosze !== amountGrosze ||
        saved.version <= data.goal.version
      ) {
        setError(t.error.generic);
        return;
      }
      onChange({ ...data, goal: saved });
      setText(null);
    } catch (cause) {
      if (!alive.current) return;
      if (cause instanceof ApiError && cause.status === 409) {
        // Saved on another phone meanwhile: show that goal, never overwrite it silently.
        try {
          const latest = await reload();
          if (!alive.current) return;
          // The parent replaces the entire analysis, including both monthly cards.
          if (
            !validGoal(latest?.goal) ||
            latest.goal.version <= data.goal.version ||
            !latest.current?.from ||
            !latest.previous?.from ||
            !Array.isArray(latest.returning) ||
            !latest.currency ||
            typeof latest.own !== 'boolean'
          ) {
            setError(t.error.generic);
            return;
          }
          onChange(latest);
          setText(null);
          setError(w.conflict);
        } catch (reloadError) {
          if (alive.current) setError(errorText(reloadError, t) || t.error.network);
        }
      } else {
        setError(errorText(cause, t) || t.error.network);
      }
    } finally {
      writing.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function submit() {
    const amount = parseGoal(text ?? '');
    if (amount === null) setInvalid((n) => n + 1);
    else return write(amount);
  }

  function open() {
    setError('');
    setInvalid(0);
    setText(amountInput(data.goal.amountGrosze ?? 0));
  }

  if (!validGoal(data.goal)) {
    return data.own ? <ErrorText>{t.error.generic}</ErrorText> : null;
  }
  const goal = goalView(data, t.analysis, locale);
  // Multiply before dividing so exact percentages such as 29% are not rounded down.
  const target = data.goal.amountGrosze;
  const progress = target
    ? Math.floor((Math.max(0, Math.min(data.current.totalGrosze, target)) * 100) / target)
    : 0;
  if (!goal && !data.own) return null;
  const limit = (grosze: number) => analysisAmount(grosze, data.currency, locale);
  return (
    <View style={styles.goal}>
      {text !== null ? (
        <>
          <Text style={styles.label}>{w.title}</Text>
          <FormField
            accessibilityLabel={w.title}
            autoFocus
            editable={!busy}
            inputMode="decimal"
            value={text}
            onChangeText={(value) => {
              setText(value);
              setError('');
              setInvalid(0);
            }}
            onSubmitEditing={() => void submit()}
            submitAttempt={invalid}
            error={
              invalid ? fill(w.invalid, { min: limit(GOAL_MIN), max: limit(GOAL_MAX) }) : undefined
            }
            style={styles.input}
          />
          <View style={styles.actions}>
            <Button compact label={w.save} busy={busy} onPress={submit} />
            <Button
              compact
              kind="secondary"
              label={w.cancel}
              disabled={busy}
              onPress={() => {
                setError('');
                setText(null);
              }}
            />
            {goal && (
              <Button
                compact
                kind="link"
                label={w.remove}
                disabled={busy}
                onPress={() => write(null)}
              />
            )}
          </View>
        </>
      ) : goal ? (
        <>
          <View style={styles.row}>
            <Text style={styles.text}>{goal.text}</Text>
            {data.own && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={w.edit}
                onPress={open}
                style={styles.pencil}
              >
                <Text aria-hidden style={styles.pencilText}>
                  ✎
                </Text>
              </Pressable>
            )}
          </View>
          <View aria-hidden style={styles.track}>
            <View style={[styles.bar, { width: `${progress}%` }]} />
          </View>
        </>
      ) : (
        <View style={styles.start}>
          <Button compact kind="link" label={`✎ ${w.set}`} a11yLabel={w.set} onPress={open} />
        </View>
      )}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const styles = themedStyles(() => ({
  goal: {
    marginTop: 14,
    paddingTop: 8,
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  label: { fontSize: 15, fontWeight: '600', color: colors.ink },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: { flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, color: colors.ink },
  pencil: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pencilText: { fontSize: 20, color: colors.ink },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' },
  bar: { height: 6, backgroundColor: colors.accent },
  start: { alignItems: 'flex-start', marginStart: -10 },
}));
