import { useEffect, useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import { clockText } from '../american';
import type { BusinessApi, Locale, Location } from '../api';
import { COMEBACK_DAYS, type ComebackForm, type ComebackProblem } from '../comeback';
import { comebackWords } from '../comebackWords';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { themedStyles } from '../theme';
import { Button, colors, ErrorText, Pressable, switchTouchTarget } from '../ui';
import { readMessagePreview } from './MessagesScreen';
import type { SalonChoice } from './SalonsScreen';

const hour = (n: number) => clockText(`${String(n).padStart(2, '0')}:00`);

/** N13 "Pora wrócić": docs/vibni/bonusy-7-vozvrat.png, the screen in the middle. */
export function ComebackSettings({
  form,
  location,
  locale,
  t,
  problem,
  onChange,
  ...preview
}: {
  form: ComebackForm;
  location: Location;
  locale: Locale;
  t: Dictionary;
  problem: ComebackProblem | null;
  onChange: (change: Partial<ComebackForm>) => void;
  api: BusinessApi;
  salon: SalonChoice;
}) {
  const w = comebackWords[locale];
  const m = t.messages;
  const check = (key: 'habit' | 'fixed', title: string, hint: string) => (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={`${title}. ${hint}`}
      accessibilityState={{ checked: form[key] }}
      aria-checked={form[key]}
      onPress={() => onChange({ [key]: !form[key] })}
      style={[styles.row, key === 'fixed' && styles.line]}
    >
      <View style={styles.grow}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.small}>{hint}</Text>
      </View>
      <View aria-hidden style={[styles.box, form[key] && styles.boxOn]}>
        {form[key] ? <Text style={styles.tick}>✓</Text> : null}
      </View>
    </Pressable>
  );
  const fact = (title: string, value: string, hint?: string, first = false) => (
    <View accessible style={[styles.row, !first && styles.line]}>
      <View style={styles.grow}>
        <Text style={styles.title}>{title}</Text>
        {hint ? <Text style={styles.small}>{hint}</Text> : null}
      </View>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
  const step = (side: 'from' | 'to', by: 1 | -1) => {
    const next = form[side] + by;
    const fits = side === 'from' ? next >= 0 && next < form.to : next > form.from && next <= 23;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${w.hours}, ${w[side]}: ${by < 0 ? w.earlier : w.later}`}
        accessibilityState={{ disabled: !fits }}
        disabled={!fits}
        onPress={() => onChange({ [side]: next })}
        style={[styles.step, !fits && { opacity: 0.4 }]}
      >
        <Text style={styles.title}>{by < 0 ? '−' : '+'}</Text>
      </Pressable>
    );
  };
  return (
    <View style={{ gap: 12 }}>
      <View style={[styles.card, styles.row]}>
        <Text aria-hidden style={[styles.title, styles.grow]}>
          {w.send}
        </Text>
        <Switch
          accessibilityLabel={w.send}
          style={switchTouchTarget}
          value={form.on}
          onValueChange={(on) => onChange({ on })}
          trackColor={{ true: colors.accent, false: colors.line }}
          thumbColor={form.on ? colors.onAccent : colors.knob}
          {...({ activeThumbColor: colors.onAccent } as object)}
        />
      </View>
      {form.on ? (
        <>
          {location.onlineBookingEnabled ? null : <ErrorText>! {w.online}</ErrorText>}
          {location.rebookReminderDays > 0 && !location.comebackEnabled ? (
            <Text style={styles.small}>{fill(w.replaces, { title: m.rebook })}</Text>
          ) : null}
          <Text role="heading" style={styles.group}>
            {w.when}
          </Text>
          <View style={styles.card}>
            {check('habit', w.habit, w.habitHint)}
            {check('fixed', w.fixed, w.fixedHint)}
            {form.fixed ? (
              <View style={styles.days}>
                <Text style={styles.small}>{w.days}</Text>
                <View style={styles.chips}>
                  {COMEBACK_DAYS.map((n) => {
                    const on = form.days.trim() === String(n);
                    return (
                      <Pressable
                        key={n}
                        accessibilityRole="button"
                        accessibilityLabel={`${w.fixed}: ${n}`}
                        accessibilityState={{ selected: on }}
                        aria-pressed={on}
                        onPress={() => onChange({ days: String(n) })}
                        style={[styles.chip, on && styles.boxOn]}
                      >
                        <Text style={[styles.title, on && { color: colors.onAccent }]}>{n}</Text>
                      </Pressable>
                    );
                  })}
                  <TextInput
                    accessibilityLabel={w.days}
                    aria-invalid={problem === 'days'}
                    keyboardType="number-pad"
                    maxLength={3}
                    value={form.days}
                    onChangeText={(days) => onChange({ days })}
                    style={[styles.input, problem === 'days' && { borderColor: colors.danger }]}
                  />
                </View>
                {problem === 'days' ? <ErrorText>! {m.badDays}</ErrorText> : null}
              </View>
            ) : null}
          </View>
          {problem === 'choose' ? <ErrorText>! {w.choose}</ErrorText> : null}
          <View style={styles.card}>
            {fact(w.booked, w.always, undefined, true)}
            {fact(w.most, w.mostValue, w.mostHint)}
            <View style={[styles.line, styles.hours]}>
              <Text style={styles.title}>{w.hours}</Text>
              {(['from', 'to'] as const).map((side) => (
                <View key={side} style={styles.hour}>
                  <Text style={[styles.small, styles.grow]}>{w[side]}</Text>
                  {step(side, -1)}
                  <Text role="status" style={styles.clock}>
                    {hour(form[side])}
                  </Text>
                  {step(side, 1)}
                </View>
              ))}
            </View>
            {fact(w.discount, w.none)}
          </View>
          <Text style={styles.small}>{w.note}</Text>
          <Preview {...preview} t={t} title={w.preview} />
        </>
      ) : null}
    </View>
  );
}

type Shown = Awaited<ReturnType<typeof readMessagePreview>>;

/** "Tak to zobaczy klient": the server's own words, in the salon's language. */
function Preview({
  api,
  salon,
  t,
  title,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  title: string;
}) {
  const [shown, setShown] = useState<Shown>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    readMessagePreview(
      api.notificationPreview(salon.orgId, salon.locationId, 'comeback'),
      stop.signal,
    ).then(
      (result) => !stop.signal.aborted && setShown(result),
      (e) => !stop.signal.aborted && setError(errorText(e, t) || t.error.network),
    );
    return () => stop.abort();
  }, [api, salon, t, retry]);
  return (
    <>
      <Text role="heading" style={styles.group}>
        {title}
      </Text>
      <View style={[styles.card, styles.letter]}>
        {shown ? (
          <>
            <Text style={styles.title}>{shown.subject}</Text>
            <Text style={{ color: colors.text, fontSize: 15 }}>{shown.text}</Text>
            <View style={styles.chips}>
              {shown.times?.map((time) => (
                <View key={time} style={styles.time}>
                  <Text style={styles.timeText}>{time}</Text>
                </View>
              ))}
            </View>
          </>
        ) : error ? (
          <>
            <Text style={styles.small}>{error}</Text>
            <Button
              kind="link"
              label={t.retry}
              onPress={() => {
                setError('');
                setRetry(retry + 1);
              }}
            />
          </>
        ) : (
          <Text style={styles.small}>{t.loading}</Text>
        )}
      </View>
    </>
  );
}

const styles = themedStyles(() => ({
  card: {
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  line: { borderTopWidth: 1, borderColor: colors.line },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 16, fontWeight: '600', color: colors.ink },
  small: { fontSize: 13, lineHeight: 18, color: colors.muted },
  group: { marginTop: 4, fontSize: 15, fontWeight: '700', color: colors.ink },
  value: {
    maxWidth: '45%',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'right',
    color: colors.ink,
  },
  box: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    borderWidth: 1,
    borderColor: colors.muted,
  },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tick: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: colors.onAccent },
  days: { gap: 8, paddingBottom: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minWidth: 52,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
  },
  input: {
    flexGrow: 1,
    flexBasis: 64,
    minWidth: 64,
    minHeight: 44,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.card,
  },
  hours: { gap: 8, paddingVertical: 12 },
  hour: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  step: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
  },
  clock: {
    minWidth: 64,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  letter: { paddingVertical: 14, gap: 8 },
  time: {
    flexGrow: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 20,
  },
  timeText: { fontSize: 14, fontWeight: '700', color: colors.ink, textAlign: 'center' },
}));
