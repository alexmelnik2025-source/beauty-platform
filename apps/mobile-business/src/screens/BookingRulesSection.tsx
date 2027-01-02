import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { Locale } from '../api';
import {
  beforeText,
  beforeVisitText,
  countText,
  deadlineExample,
  horizonExample,
  leadExample,
  ruleUnit,
  stepExample,
  typedDays,
  typedMinutes,
  type RuleUnit,
} from '../bookingRules';
import { todayIn } from '../day';
import { fill, type Dictionary } from '../i18n';
import { SLOT_STEPS } from '../salon';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { BottomSheet } from './SaveBar';
import { useSalonValue, type SalonDraft } from './SalonDraft';
import { themedStyles } from '../theme';

type Rule = 'lead' | 'horizon' | 'deadline' | 'step';

const fields = {
  lead: 'minLeadMinutes',
  horizon: 'bookingHorizonDays',
  deadline: 'clientCancelDeadlineMinutes',
} as const;
const choices: Record<Rule, readonly number[]> = {
  lead: [0, 60, 120, 1440],
  horizon: [14, 30, 60, 90],
  deadline: [0, 60, 120, 1440],
  step: SLOT_STEPS,
};
const rules: readonly Rule[] = ['lead', 'horizon', 'deadline', 'step'];
const unitList: readonly RuleUnit[] = ['minute', 'hour', 'day'];

/** «Правила записи»: what each rule means for a visit at 15:00, and its value. */
export function BookingRulesSection({
  draft,
  t,
  locale,
  problems,
}: {
  draft: SalonDraft;
  t: Dictionary;
  locale: Locale;
  /** What the server refused, under its row. */
  problems: Partial<Record<Rule, string>>;
}) {
  const w = t.settings.rules;
  const values = useSalonValue(draft, () => draft.values);
  const [open, setOpen] = useState<Rule | null>(null);
  const today = todayIn(values.timezone || undefined);

  const current = (rule: Rule) =>
    rule === 'step' ? values.slotStepMinutes : Number(values[fields[rule]]);
  const known = (rule: Rule) => rule === 'step' || /^\d+$/.test(values[fields[rule]].trim());

  function example(rule: Rule) {
    const value = current(rule);
    if (!known(rule)) return '';
    if (rule === 'lead') return leadExample(value, w, locale);
    if (rule === 'deadline') return deadlineExample(value, w, locale);
    return rule === 'step' ? stepExample(value) : horizonExample(value, today, w, locale);
  }
  function valueText(rule: Rule) {
    const value = current(rule);
    if (!known(rule)) return '—';
    if (rule === 'step') return fill(w.every, { n: String(value) });
    return rule === 'horizon'
      ? fill(w.ahead, { n: countText(value, 'day', locale) })
      : beforeText(value, w, locale);
  }
  function optionText(rule: Rule, value: number) {
    if (rule === 'step') return fill(w.everyOption, { n: String(value) });
    return rule === 'horizon'
      ? fill(w.aheadOption, { n: countText(value, 'day', locale) })
      : beforeVisitText(value, w, locale);
  }
  function choose(rule: Rule, value: number) {
    if (rule === 'step') draft.change('slotStepMinutes', value);
    else draft.change(fields[rule], String(value));
    setOpen(null);
  }

  return (
    <Card>
      {rules.map((rule, i) => (
        <View key={rule} style={i > 0 && styles.divided}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${w[rule]}: ${valueText(rule)}`}
            accessibilityHint={problems[rule] ?? example(rule)}
            onPress={() => setOpen(rule)}
            style={styles.row}
          >
            <View style={styles.words}>
              <Text style={styles.title}>{w[rule]}</Text>
              <Text style={styles.hint}>{example(rule)}</Text>
            </View>
            <View style={styles.side}>
              <Text style={styles.value}>{valueText(rule)}</Text>
              <Text aria-hidden style={styles.arrow}>
                ›
              </Text>
            </View>
          </Pressable>
          {problems[rule] ? <ErrorText>! {problems[rule]}</ErrorText> : null}
        </View>
      ))}
      {open ? (
        <RuleSheet
          key={open}
          t={t}
          rule={open}
          value={known(open) ? current(open) : null}
          hint={example(open)}
          label={(value) => optionText(open, value)}
          onChoose={(value) => choose(open, value)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </Card>
  );
}

function RuleSheet(props: {
  t: Dictionary;
  rule: Rule;
  value: number | null;
  hint: string;
  label: (value: number) => string;
  onChoose: (value: number) => void;
  onClose: () => void;
}) {
  const { t, rule, value } = props;
  const w = t.settings.rules;
  const days = rule === 'horizon';
  const own = value !== null && !choices[rule].includes(value);
  const start = days || value === null ? null : ruleUnit(value);
  const [typing, setTyping] = useState(false);
  const [unit, setUnit] = useState<RuleUnit>(start && value ? start.unit : 'hour');
  const [text, setText] = useState(value === null ? '' : String(start?.n ?? value));
  const [wrong, setWrong] = useState(false);

  function done() {
    const next = days ? typedDays(text) : typedMinutes(text, unit);
    if (next === null) setWrong(true);
    else props.onChoose(next);
  }

  return (
    <BottomSheet
      title={w[rule]}
      hint={props.hint}
      closeLabel={t.settings.close}
      onClose={props.onClose}
    >
      {typing ? (
        <>
          <TextInput
            autoFocus
            accessibilityLabel={w.amount}
            aria-invalid={wrong}
            keyboardType="number-pad"
            maxLength={5}
            value={text}
            onChangeText={(next) => {
              setText(next);
              setWrong(false);
            }}
            onSubmitEditing={done}
            style={[styles.input, wrong && { borderColor: colors.danger }]}
          />
          {days ? (
            <Text style={styles.hint}>{w.units.day}</Text>
          ) : (
            <View accessibilityRole="radiogroup" style={styles.units}>
              {unitList.map((item) => (
                <Pressable
                  key={item}
                  accessibilityRole="radio"
                  accessibilityLabel={w.units[item]}
                  accessibilityState={{ checked: unit === item }}
                  aria-checked={unit === item}
                  onPress={() => {
                    setUnit(item);
                    setWrong(false);
                  }}
                  style={[styles.unit, unit === item && styles.unitOn]}
                >
                  <Text style={[styles.unitText, unit === item && { color: colors.onAccent }]}>
                    {w.units[item]}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          {wrong ? <ErrorText>! {days ? w.badDays : w.badTime}</ErrorText> : null}
          <Button label={t.settings.done} onPress={done} />
        </>
      ) : (
        <View accessibilityRole="radiogroup" accessibilityLabel={w[rule]} style={styles.options}>
          {[...choices[rule], ...(own ? [value] : [])].map((option) => (
            <Pressable
              key={option}
              accessibilityRole="radio"
              accessibilityLabel={props.label(option)}
              accessibilityState={{ checked: option === value }}
              aria-checked={option === value}
              onPress={() => props.onChoose(option)}
              style={styles.option}
            >
              <Text style={styles.optionText}>{props.label(option)}</Text>
              {option === value ? (
                <Text aria-hidden style={styles.optionText}>
                  ✓
                </Text>
              ) : null}
            </Pressable>
          ))}
          {rule === 'step' ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.settings.other}
              onPress={() => setTyping(true)}
              style={styles.option}
            >
              <Text style={styles.optionText}>{t.settings.other}</Text>
            </Pressable>
          )}
        </View>
      )}
    </BottomSheet>
  );
}

const styles = themedStyles(() => ({
  divided: { borderTopWidth: 1, borderTopColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingVertical: 12 },
  words: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  hint: { fontSize: 14, color: colors.muted },
  side: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '46%' },
  value: { fontSize: 15, fontWeight: '700', color: colors.ink, flexShrink: 1, textAlign: 'right' },
  arrow: { fontSize: 20, color: colors.muted },
  options: { marginTop: -4, marginBottom: -8 },
  option: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  optionText: { fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 18,
    color: colors.ink,
  },
  units: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  unit: {
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 16,
  },
  unitOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  unitText: { fontSize: 15, fontWeight: '600', color: colors.ink },
}));
