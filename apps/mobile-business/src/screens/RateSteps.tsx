import { validRatePlan, type TeamRatesData, type RatePlan } from '../rateStepsApi';
import { currencySign, moneyLocale } from '../money';
import { Text, View } from 'react-native';
import type { Locale } from '../api';
import { percentText, stepExample, type StepDraft } from '../commissions';
import { amountDigits } from '../day';
import { FormField } from '../formFields';
import { fill } from '../i18n';
import { Card, colors, Pressable } from '../ui';
import { rateStepWords } from './rateStepWords';
import { themedStyles } from '../theme';

type Display = { locale: Locale; currency: string };
export function money(amount: number, { locale, currency }: Display) {
  return (
    new Intl.NumberFormat(moneyLocale(currency, locale), amountDigits(amount)).format(
      amount / 100,
    ) +
    ' ' +
    currencySign(currency)
  );
}

export function RateProgress(props: Display & { person: TeamRatesData['staff'][number] }) {
  const { person, locale } = props;
  const { ratePlan } = person;
  const amount = person.monthServicesGrosze;
  if (
    !ratePlan ||
    !validRatePlan(ratePlan) ||
    amount == null ||
    !Number.isSafeInteger(amount) ||
    amount < 0
  )
    return null;
  const { steps } = ratePlan;
  const w = rateStepWords[locale];
  const index = steps.findIndex((step) => step.fromGrosze > amount);
  const next = steps[index];
  const current = steps[(index < 0 ? steps.length : index) - 1]!;
  const progress = next ? (amount * 100) / next.fromGrosze : 100;
  return (
    <Card>
      <Text style={s.hint}>{w.now}</Text>
      <Text style={s.current}>{percentText(current.percent, locale)}</Text>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={w.revenue}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(progress)}
        style={s.track}
      >
        <View style={[s.fill, { width: `${progress}%` }]} />
      </View>
      <View style={s.amounts}>
        <Text style={s.label}>{fill(w.month, { amount: money(amount, props) })}</Text>
        {next && <Text style={s.hint}>{money(next.fromGrosze, props)}</Text>}
      </View>
      {next && (
        <Text style={s.bold}>
          {fill(w.next, {
            amount: money(next.fromGrosze - amount, props),
            percent: percentText(next.percent, locale),
          })}
        </Text>
      )}
    </Card>
  );
}

export function RateSteps(
  props: Display & {
    large: boolean;
    rows: StepDraft[];
    update: (rows: StepDraft[]) => void;
    whole: boolean;
    choose: (whole: boolean) => void;
    /** Both ways to count are shown; otherwise one row with the chosen one. */
    choosing: boolean;
    openChoice: () => void;
    steps?: RatePlan['steps'];
    busy: boolean;
    error?: { index: number; field: 'from' | 'percent'; message: string };
    label: string;
  },
) {
  const { large, rows, update, whole, choose, steps, busy, locale, currency, error } = props;
  const w = rateStepWords[locale];
  const choosing = props.choosing || typeof whole !== 'boolean';
  const plan = steps && { steps, wholeMonth: whole };
  const example = plan && validRatePlan(plan) ? stepExample(plan) : undefined;
  const field = (row: StepDraft, index: number, key: keyof StepDraft) => {
    const threshold = key === 'from';
    return (
      <View
        style={large ? s.inputRow : { flex: threshold ? 2 : 1, minWidth: threshold ? 112 : 76 }}
      >
        <FormField
          keyboardType="decimal-pad"
          accessibilityLabel={
            (threshold ? w.from + ' ' + currencySign(currency) : props.label + ' %') +
            ' ' +
            (index + 1)
          }
          editable={!busy && !(threshold && !index)}
          selectTextOnFocus
          value={row[key]}
          containerStyle={large ? { flex: 1 } : undefined}
          style={[s.input, large ? { paddingRight: 9 } : threshold && { paddingRight: 42 }]}
          error={error?.index === index && error.field === key ? error.message : undefined}
          onChangeText={(value) =>
            update(rows.map((item, i) => (index === i ? { ...item, [key]: value } : item)))
          }
        />
        <Text
          pointerEvents="none"
          aria-hidden
          style={[s.suffix, large && { position: 'relative', right: 0, top: 6 }]}
        >
          {threshold ? currencySign(currency) : '%'}
        </Text>
      </View>
    );
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={s.hint}>{w.revenue}</Text>
      {rows.map((row, index) => (
        <View key={index} style={s.row}>
          <Text style={s.label}>{w.from}</Text>
          {field(row, index, 'from')}
          {field(row, index, 'percent')}
          {index > 0 && rows.length > 2 && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              accessibilityLabel={w.remove + ' ' + (index + 1)}
              style={s.remove}
              onPress={() => update(rows.filter((_, i) => i !== index))}
            >
              <Text style={s.cross}>×</Text>
            </Pressable>
          )}
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        style={s.add}
        onPress={() => update([...rows, { from: '', percent: '' }])}
      >
        <Text style={s.bold}>{w.add}</Text>
      </Pressable>
      {choosing ? (
        <Text style={s.bold}>{w.method}</Text>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={w.method + ' ' + (whole ? w.wholeShort : w.excessShort)}
          accessibilityState={{ expanded: false, disabled: busy }}
          disabled={busy}
          style={s.method}
          onPress={props.openChoice}
        >
          <Text style={s.bold}>{w.method}</Text>
          <Text style={s.chosen}>{whole ? w.wholeShort : w.excessShort} ›</Text>
        </Pressable>
      )}
      {(choosing ? [true, false] : []).map((all) => (
        <Pressable
          key={String(all)}
          accessibilityRole="radio"
          accessibilityState={{ checked: whole === all }}
          aria-checked={whole === all}
          disabled={busy}
          style={s.choice}
          onPress={() => choose(all)}
        >
          <View style={{ flex: 1 }}>
            <Text style={s.bold}>{all ? w.whole : w.excess}</Text>
            {(!all || currency === 'PLN') && (
              <Text style={s.hint}>{all ? w.first : w.previous}</Text>
            )}
          </View>
          <View style={[s.radio, whole === all && s.checked]} />
        </Pressable>
      ))}
      {example && (
        <Text style={s.example}>
          {fill(w.example, { amount: money(example.amount, props) })}{' '}
          <Text style={s.bold}>{money(example.pay, props)}</Text>
        </Text>
      )}
    </View>
  );
}

const s = themedStyles(() => ({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  amounts: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 },
  label: { fontSize: 15, color: colors.ink, flexShrink: 1 },
  bold: { fontSize: 16, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  hint: { fontSize: 14, color: colors.muted, flexShrink: 1 },
  current: { fontSize: 34, fontWeight: '800', color: colors.ink },
  track: { height: 10, borderRadius: 5, backgroundColor: colors.soft, marginTop: 8 },
  fill: { height: 10, borderRadius: 5, backgroundColor: colors.accent },
  input: {
    minHeight: 46,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 12,
    paddingLeft: 9,
    paddingRight: 25,
    fontSize: 17,
    fontWeight: '600',
    color: colors.ink,
  },
  inputRow: { width: '100%', flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  suffix: {
    position: 'absolute',
    right: 7,
    top: 14,
    fontSize: 14,
    fontWeight: '600',
    color: colors.muted,
  },
  remove: { alignItems: 'center', justifyContent: 'center' },
  cross: { fontSize: 22, color: colors.muted },
  add: {
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderColor: colors.line,
    paddingBottom: 8,
  },
  method: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  chosen: { fontSize: 15, color: colors.muted, flexShrink: 1 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.line },
  checked: { borderColor: colors.accent, borderWidth: 7 },
  example: {
    backgroundColor: colors.background,
    padding: 12,
    borderRadius: 14,
    fontSize: 15,
    color: colors.ink,
  },
}));
