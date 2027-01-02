import { useEffect, useRef, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { analysisAmount } from '../analysis';
import { ApiError, type BusinessApi, type Locale, type SalonPlanSettings } from '../api';
import { dayTitle } from '../day';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { FormScrollView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import {
  parsePlanAmount,
  PLAN_AMOUNT_MAX,
  planAmountInput,
  planBody,
  planChanged,
  planForm,
  shorterDay,
  shorterGoal,
  validPlanSettings,
  type PlanForm,
} from '../salonPlan';
import { salonPlanWords } from '../salonPlanWords';
import { durationText } from '../services';
import { themedStyles } from '../theme';
import { Button, colors, ErrorText, Pressable, switchTouchTarget } from '../ui';
import { monthStart } from '../week';
import { withNetworkTimeout } from './HistoryScreen';
import { MonthCalendar } from './MonthCalendar';
import type { SalonChoice } from './SalonsScreen';
import { BottomSheet, SaveBar, useBackButton, useLeaveCheck } from './SaveBar';

type Sheet = { kind: 'day' } | { kind: 'person'; id: string } | { kind: 'add' } | { kind: 'from' };

/**
 * N34 "Cele" (docs/vibni/kalendar-3-mesyac-celi.png, on the right): the owner sets what a full day
 * should bring, from which day, and who sees it. The specialist's own monthly goal is another one.
 */
export function SalonGoalsScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  /** The name of the screen below. */
  back: string;
  onSaved?: () => void;
  onBack: () => void;
}) {
  const { api, t, locale, salon } = props;
  const w = salonPlanWords[locale];
  const [data, setData] = useState<SalonPlanSettings | null>(null);
  const [form, setForm] = useState<PlanForm | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const writing = useRef(false);

  function show(next: SalonPlanSettings) {
    if (!validPlanSettings(next)) throw new ApiError(200, 'Invalid plan settings');
    setData(next);
    setForm(planForm(next));
  }
  useEffect(() => {
    if (data) return;
    const controller = screenRead(() => setAttempt((n) => n + 1));
    const { signal } = controller;
    withNetworkTimeout(api.planSettings(salon.orgId, salon.locationId, signal), signal)
      .then((next) => {
        if (!signal.aborted) show(next);
      })
      .catch((e) => {
        if (!signal.aborted) setError(errorText(e, t));
      });
    return () => controller.abort();
  }, [api, salon, t, attempt, data]);

  const dirty = !!data && !!form && planChanged(data, form);
  async function save(): Promise<boolean> {
    if (!data || !form || writing.current) return false;
    writing.current = true;
    setBusy(true);
    setError('');
    setInfo('');
    try {
      show(
        await withNetworkTimeout(
          api.savePlanSettings(salon.orgId, salon.locationId, planBody(data, form)),
        ),
      );
      setInfo(t.salon.saved);
      props.onSaved?.();
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Saved on another phone meanwhile: show those goals, never overwrite them silently.
        try {
          show(await withNetworkTimeout(api.planSettings(salon.orgId, salon.locationId)));
          setError(w.conflict);
        } catch (again) {
          setError(errorText(again, t) || t.error.network);
        }
      } else {
        setError(errorText(e, t) || t.error.network);
      }
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  const check = useLeaveCheck({
    t,
    dirty,
    what: w.changed,
    busy,
    save,
    discard: () => data && setForm(planForm(data)),
  });
  const back = () => check.leave(props.onBack);
  useBackButton(back);

  const edit = (change: Partial<PlanForm>) => {
    setInfo('');
    setError('');
    setForm((now) => now && { ...now, ...change });
  };
  const money = (amount: number | null) =>
    amount === null ? '—' : analysisAmount(amount, data?.currency ?? salon.currency, locale);
  const length = (minutes: number) => durationText(minutes, t.services.units);
  const own = data?.staff.filter((row) => form?.staff[row.id] !== undefined) ?? [];
  const others = data?.staff.filter((row) => form?.staff[row.id] === undefined) ?? [];
  const sheetPerson = sheet?.kind === 'person' && data?.staff.find((row) => row.id === sheet.id);

  return (
    <View style={styles.screen} testID="salon-goals">
      <Pressable
        testID="salon-goals-back"
        accessibilityRole="button"
        accessibilityLabel={props.back}
        disabled={busy}
        onPress={back}
        style={styles.back}
      >
        <Text style={styles.title}>‹ {props.back}</Text>
      </Pressable>
      <FormScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.heading}>
          {w.title}
        </Text>
        {info && !dirty ? (
          <Text role="status" style={styles.title}>
            {info}
          </Text>
        ) : null}
        {!data || !form ? (
          error ? (
            <>
              <ErrorText>{error}</ErrorText>
              <Button
                label={t.retry}
                onPress={() => {
                  setError('');
                  setAttempt((n) => n + 1);
                }}
              />
            </>
          ) : (
            <Text accessibilityRole="progressbar" style={styles.small}>
              {t.loading}
            </Text>
          )
        ) : (
          <>
            <View style={styles.card}>
              <Row
                testID="goal-full-day"
                title={w.fullDay}
                hint={length(form.fullDayMinutes)}
                value={money(form.amount)}
                disabled={busy}
                onPress={() => setSheet({ kind: 'day' })}
              />
              {form.amount ? (
                <Row
                  line
                  title={w.shorter}
                  hint={w.auto}
                  value={`${length(shorterDay(form.fullDayMinutes))} = ${money(shorterGoal(form))}`}
                />
              ) : null}
              <Row
                line
                testID="goal-from"
                title={w.from}
                value={dayTitle(form.from, locale)}
                disabled={busy}
                onPress={() => setSheet({ kind: 'from' })}
              />
            </View>
            {data.staff.length ? (
              <>
                <Text role="heading" style={styles.group}>
                  {w.other}
                </Text>
                <View style={styles.card}>
                  {own.map((row, i) => (
                    <Row
                      key={row.id}
                      line={i > 0}
                      testID={'goal-' + row.id}
                      title={row.displayName}
                      value={money(form.staff[row.id]!)}
                      disabled={busy}
                      onPress={() => setSheet({ kind: 'person', id: row.id })}
                    />
                  ))}
                  {own.length && others.length ? (
                    <Row
                      line
                      title={w.others}
                      hint={others.map((row) => row.displayName).join(', ')}
                      value={money(form.amount)}
                    />
                  ) : null}
                  {others.length ? (
                    <Row
                      line={own.length > 0}
                      testID="goal-add"
                      title={w.add}
                      disabled={busy}
                      onPress={() => setSheet({ kind: 'add' })}
                    />
                  ) : null}
                </View>
              </>
            ) : null}
            <Text role="heading" style={styles.group}>
              {w.who}
            </Text>
            <View style={styles.card}>
              {(
                [
                  ['seesOwn', w.seesOwn],
                  ['seesAll', w.seesAll],
                ] as const
              ).map(([key, label], i) => (
                <View key={key} style={[styles.row, i > 0 && styles.line]}>
                  <Text aria-hidden style={[styles.title, styles.grow, { flexBasis: 0 }]}>
                    {label}
                  </Text>
                  <Switch
                    accessibilityLabel={label}
                    style={switchTouchTarget}
                    value={form[key]}
                    disabled={busy}
                    onValueChange={(on) => edit({ [key]: on })}
                    trackColor={{ true: colors.accent, false: colors.line }}
                    thumbColor={form[key] ? colors.onAccent : colors.knob}
                    {...({ activeThumbColor: colors.onAccent } as object)}
                  />
                </View>
              ))}
            </View>
            <Text style={styles.small}>{w.ownNote}</Text>
            <Text style={styles.small}>{w.note}</Text>
          </>
        )}
      </FormScrollView>
      {data && (dirty || error) ? (
        dirty ? (
          <SaveBar label={t.settings.save} busy={busy} error={error} onSave={save} />
        ) : (
          <View style={styles.problem}>
            <ErrorText>{error}</ErrorText>
          </View>
        )
      ) : null}
      {check.sheet}
      {data && form && sheet?.kind === 'day' ? (
        <AmountSheet
          t={t}
          locale={locale}
          title={w.fullDay}
          amount={form.amount}
          money={money}
          currency={data.currency}
          minutes={form.fullDayMinutes}
          onClose={() => setSheet(null)}
          onApply={(amount, fullDayMinutes) => {
            edit({ amount, fullDayMinutes });
            setSheet(null);
          }}
        />
      ) : null}
      {data && form && sheetPerson ? (
        <AmountSheet
          key={sheetPerson.id}
          t={t}
          locale={locale}
          title={sheetPerson.displayName}
          amount={form.staff[sheetPerson.id] ?? null}
          money={money}
          currency={data.currency}
          onSame={() => {
            const staff = { ...form.staff };
            delete staff[sheetPerson.id];
            edit({ staff });
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
          onApply={(amount) => {
            const staff = { ...form.staff };
            if (amount === null) delete staff[sheetPerson.id];
            else staff[sheetPerson.id] = amount;
            edit({ staff });
            setSheet(null);
          }}
        />
      ) : null}
      {sheet?.kind === 'add' ? (
        <BottomSheet title={w.add} closeLabel={t.settings.close} onClose={() => setSheet(null)}>
          {others.map((row) => (
            <Button
              key={row.id}
              kind="secondary"
              label={row.displayName}
              onPress={() => setSheet({ kind: 'person', id: row.id })}
            />
          ))}
        </BottomSheet>
      ) : null}
      {data && form && sheet?.kind === 'from' ? (
        <FromSheet
          t={t}
          locale={locale}
          from={form.from}
          today={data.today}
          onClose={() => setSheet(null)}
          onPick={(from) => {
            edit({ from });
            setSheet(null);
          }}
        />
      ) : null}
    </View>
  );
}

function Row(props: {
  title: string;
  hint?: string;
  value?: string;
  line?: boolean;
  testID?: string;
  disabled?: boolean;
  onPress?: () => void;
}) {
  const style = [styles.block, props.line && styles.line];
  const body = (
    <>
      <View style={styles.pair}>
        <Text style={[styles.title, styles.grow]}>{props.title}</Text>
        {props.value || props.onPress ? (
          <View style={styles.end}>
            {props.value ? <Text style={styles.value}>{props.value}</Text> : null}
            {props.onPress ? (
              <Text aria-hidden style={styles.small}>
                ›
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
      {props.hint ? <Text style={styles.small}>{props.hint}</Text> : null}
    </>
  );
  return props.onPress ? (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={[props.title, props.hint, props.value].filter(Boolean).join(', ')}
      disabled={props.disabled}
      onPress={props.onPress}
      style={style}
    >
      {body}
    </Pressable>
  ) : (
    <View accessible style={style}>
      {body}
    </View>
  );
}

/** The amount of a full day; for the whole salon also how long a full day is. */
function AmountSheet(props: {
  t: Dictionary;
  locale: Locale;
  title: string;
  amount: number | null;
  money: (amount: number) => string;
  currency: string;
  minutes?: number;
  onSame?: () => void;
  onClose: () => void;
  onApply: (amount: number | null, minutes: number) => void;
}) {
  const w = salonPlanWords[props.locale];
  const [text, setText] = useState(planAmountInput(props.amount));
  const [minutes, setMinutes] = useState(props.minutes ?? 0);
  const [invalid, setInvalid] = useState(0);
  function apply() {
    const amount = parsePlanAmount(text);
    if (amount === undefined) setInvalid((n) => n + 1);
    else props.onApply(amount, minutes);
  }
  const step = (by: number) => {
    const next = minutes + by;
    const fits = next >= 60 && next <= 1440;
    const label = `${w.hours}: ${durationText(next, props.t.services.units)}`;
    return (
      <Pressable
        testID={by < 0 ? 'goal-hours-less' : 'goal-hours-more'}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !fits }}
        disabled={!fits}
        onPress={() => setMinutes(next)}
        style={[styles.step, !fits && { opacity: 0.4 }]}
      >
        <Text style={styles.title}>{by < 0 ? '−' : '+'}</Text>
      </Pressable>
    );
  };
  return (
    <BottomSheet
      title={props.title}
      closeLabel={props.t.settings.close}
      onClose={props.onClose}
      hint={w.fullDay === props.title ? undefined : w.fullDay}
    >
      <Text aria-hidden style={styles.small}>
        {w.target}, {props.currency}
      </Text>
      <FormField
        testID="goal-amount"
        accessibilityLabel={`${w.target} · ${props.title}`}
        autoFocus
        inputMode="decimal"
        value={text}
        onChangeText={(next) => {
          setText(next);
          setInvalid(0);
        }}
        onSubmitEditing={apply}
        submitAttempt={invalid}
        error={invalid ? fill(w.invalid, { max: props.money(PLAN_AMOUNT_MAX) }) : undefined}
        style={styles.input}
      />
      {props.minutes ? (
        <View style={styles.hours}>
          <Text style={[styles.title, styles.grow]}>{w.hours}</Text>
          <View style={styles.stepper}>
            {step(-30)}
            <Text role="status" style={styles.length}>
              {durationText(minutes, props.t.services.units)}
            </Text>
            {step(30)}
          </View>
        </View>
      ) : null}
      <Button label={w.apply} onPress={apply} />
      {props.onSame && props.amount !== null ? (
        <Button kind="secondary" label={w.same} onPress={props.onSame} />
      ) : null}
    </BottomSheet>
  );
}

function FromSheet(props: {
  t: Dictionary;
  locale: Locale;
  from: string;
  today: string;
  onClose: () => void;
  onPick: (date: string) => void;
}) {
  const [month, setMonth] = useState(monthStart(props.from));
  return (
    <BottomSheet
      title={salonPlanWords[props.locale].from}
      closeLabel={props.t.settings.close}
      onClose={props.onClose}
    >
      <MonthCalendar
        month={month}
        from={props.from}
        to={props.from}
        min={props.today}
        locale={props.locale}
        t={props.t}
        disabled={false}
        onMonth={setMonth}
        onPick={props.onPick}
      />
    </BottomSheet>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: colors.background },
  back: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, alignSelf: 'flex-start' },
  content: { padding: 12, paddingTop: 0, paddingBottom: 32, gap: 12 },
  heading: { fontSize: 26, fontWeight: '700', color: colors.ink },
  group: { marginTop: 4, fontSize: 15, fontWeight: '700', color: colors.ink },
  card: {
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  row: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  block: { minHeight: 52, justifyContent: 'center', gap: 2, paddingVertical: 8 },
  // A word wider than its half goes to a line of its own instead of breaking.
  pair: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 },
  end: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 'auto',
  },
  line: { borderTopWidth: 1, borderColor: colors.line },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' },
  title: { maxWidth: '100%', fontSize: 16, fontWeight: '600', color: colors.ink },
  small: { fontSize: 14, lineHeight: 19, color: colors.muted },
  value: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: colors.ink },
  problem: { paddingHorizontal: 20, paddingVertical: 10 },
  input: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    fontSize: 18,
    color: colors.ink,
    backgroundColor: colors.card,
  },
  hours: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto' },
  step: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
  },
  length: { minWidth: 64, textAlign: 'center', fontSize: 16, fontWeight: '700', color: colors.ink },
}));
