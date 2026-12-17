import { loyaltyMoney } from '../loyalty';
import { loyaltyCount, loyaltyWords } from '../loyaltyWords';
import { AddButton, Setting, styles as layout, Choice } from './LoyaltyControls';
import { chipStyles } from './chipStyles';
import { FieldError, FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale, LoyaltyBonusRules } from '../api';
import {
  bonusGives,
  bonusRows,
  bonusToSave,
  EMPTY_BONUS,
  MAX_BONUS_RULES,
  toggled,
  type BonusRow,
} from '../bonusRules';
import { errorText } from '../errors';
import { daysText, shortWeekday } from '../happyHours';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

/** A null entry removes a row. Other entries hold only fields the user changed. */
export type RuleRowChanges<Row> = Record<string, Partial<Row> | null>;

export function editableRuleRows<Row extends object>(
  saved: { id: string }[],
  values: Row[],
  empty: Row,
  changes: RuleRowChanges<Row>,
  onChange: (next: RuleRowChanges<Row>) => void,
) {
  const all = values.map((value, index) => ({ key: `saved:${saved[index]!.id}`, value }));
  for (const key of Object.keys(changes)) {
    if (key.startsWith('new:')) all.push({ key, value: empty });
  }
  const rows = all
    .filter(({ key }) => changes[key] !== null)
    .map(({ key, value }) => ({ key, value: { ...value, ...changes[key] } }));

  return {
    rows,
    change: (key: string, fields: Partial<Row>) =>
      onChange({ ...changes, [key]: { ...changes[key], ...fields } }),
    remove: (key: string) => onChange({ ...changes, [key]: null }),
    add: () => onChange({ ...changes, [`new:${Object.keys(changes).length}`]: {} }),
  };
}

export function BonusRulesSection(props: {
  open: boolean;
  onOpen: () => void;
  general: number;
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
}) {
  const { api, t, salon, locale } = props;
  const l = t.loyalty;
  const w = loyaltyWords[locale];
  const [chooseStaff, setChooseStaff] = useState(false);
  const money = (value: number) => loyaltyMoney(value, salon.currency, locale);
  const [data, setData] = useState<LoyaltyBonusRules | null>(null);
  const [staff, setStaff] = useState<{ id: string; name: string; local: boolean }[]>([]);
  const [draft, setDraft] = useFormDraft<{
    session: symbol;
    custom?: boolean;
    rows: RuleRowChanges<BonusRow>;
  } | null>('loyaltyBonus.rows', null);
  const [showProblems, setShowProblems] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.loyaltyBonusRules(salon.orgId),
      api.staff(salon.orgId, salon.locationId),
    ]).then(
      ([rules, team]) => {
        if (!alive) return;
        setData(rules);
        // This salon's specialists, plus any of another salon already named in a rule.
        const known = new Map(team.filter((s) => s.active).map((s) => [s.id, s.displayName]));
        const localIds = new Set(known.keys());
        for (const rule of rules.rules) {
          for (const s of rule.staff) if (!known.has(s.id)) known.set(s.id, s.displayName);
        }
        setStaff([...known].map(([id, name]) => ({ id, name, local: localIds.has(id) })));
      },
      (e: unknown) => alive && setNote({ text: errorText(e, t) || t.offline.title, bad: true }),
    );
    return () => {
      alive = false;
    };
  }, [api, salon, t, loadAttempt]);

  if (!data) {
    return note ? (
      <Card>
        <ErrorText>{note.text}</ErrorText>
        <Button
          kind="secondary"
          label={t.day.refresh}
          onPress={() => {
            setNote(null);
            setLoadAttempt((attempt) => attempt + 1);
          }}
        />
      </Card>
    ) : null;
  }

  if (!props.open)
    return (
      <Setting
        label={w.promos}
        value={loyaltyCount(locale, 'active', data.rules.length)}
        onPress={props.onOpen}
      />
    );
  const message = note ? (
    note.bad ? (
      <ErrorText>{note.text}</ErrorText>
    ) : (
      <Text role="status" style={styles.info}>
        {note.text}
      </Text>
    )
  ) : null;

  async function persist(rows: BonusRow[]) {
    if (pending.current) return;
    const checked = bonusToSave(rows);
    setShowProblems(!checked.ok);
    if (!checked.ok) return setNote(null);
    pending.current = true;
    setBusy(true);
    try {
      setData(await api.saveLoyaltyBonusRules(salon.orgId, checked.save));
      setDraft((current) => (current?.session === draft?.session ? null : current));
      setChooseStaff(false);
      setNote({ text: l.bonusSaved, bad: false });
    } catch (e) {
      const text = errorText(e, t);
      setNote(text ? { text, bad: true } : null);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  if (!draft) {
    const saved = bonusRows(data);
    const candidates = staff.filter(
      (person) =>
        person.local &&
        !data.rules.some(
          (rule) =>
            rule.multiplier === 2 &&
            !rule.extraPoints &&
            !rule.withinDays &&
            !rule.weekdays.length &&
            rule.staff.some((s) => s.id === person.id),
        ),
    );
    const ideas = [
      { name: w.quiet, hint: w.quietHint, weekdays: [1, 2, 3], multiplier: 2 },
      { name: w.specialist, hint: w.specialistHint, weekdays: [], multiplier: 2, staff: true },
      {
        name: w.returnVisit,
        hint: fill(w.returnHint, { extra: money(10) }),
        weekdays: [],
        multiplier: 1,
        withinDays: 21,
        extraPoints: 10,
      },
      { name: w.saturday, hint: w.saturdayHint, weekdays: [6], multiplier: 3 },
    ].filter((idea) =>
      idea.staff
        ? candidates.length > 0
        : !data.rules.some(
            (rule) =>
              !rule.staff.length &&
              rule.weekdays.join() === idea.weekdays.join() &&
              rule.multiplier === idea.multiplier &&
              rule.extraPoints === (idea.extraPoints ?? 0) &&
              rule.withinDays === (idea.withinDays ?? null),
          ),
    );
    function edit(add: boolean) {
      setNote(null);
      setChooseStaff(false);
      setDraft({ session: Symbol(), custom: add, rows: add ? { 'new:0': {} } : {} });
    }
    return (
      <View style={{ gap: 12 }}>
        <Text style={layout.muted}>{w.promoHint}</Text>
        <Text style={layout.caption}>{w.active}</Text>
        {!saved.length && <Text style={layout.muted}>{l.bonusNone}</Text>}
        {data.rules.map((rule) => (
          <Card key={rule.id}>
            <View style={[layout.row, layout.wrap]}>
              <View style={[layout.badge, layout.black, { maxWidth: '40%' }]}>
                <Text style={[layout.rate, layout.white]}>{bonusGives(rule)}</Text>
              </View>
              <View style={layout.details}>
                <Text style={layout.bold}>{rule.name}</Text>
                <Text style={layout.muted}>
                  {[
                    rule.weekdays.length === 0
                      ? l.bonusEveryDay
                      : daysText(rule.weekdays, locale, l.bonusEveryDay),
                    rule.staff.length === 0
                      ? l.bonusEveryone
                      : rule.staff.map((s) => s.displayName).join(', '),
                    rule.withinDays !== null
                      ? fill(l.bonusWithinLine, { days: String(rule.withinDays) })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
            </View>
            <Text style={layout.example}>
              {fill(w.promoExample, {
                price: money(100),
                base: money(props.general),
                total: money(
                  props.general ? props.general * rule.multiplier + rule.extraPoints : 0,
                ),
              })}
            </Text>
          </Card>
        ))}
        {message}
        <Button kind="link" label={l.bonusChange} disabled={busy} onPress={() => edit(false)} />
        {saved.length < MAX_BONUS_RULES && (
          <>
            {ideas.length > 0 && <Text style={layout.caption}>{w.ideas}</Text>}
            {ideas.map((idea) => {
              const add = (staffIds: string[]) =>
                persist([
                  ...saved,
                  {
                    ...EMPTY_BONUS,
                    name: idea.name,
                    weekdays: idea.weekdays,
                    multiplier: String(idea.multiplier),
                    extraPoints: String(idea.extraPoints ?? 0),
                    withinDays: String(idea.withinDays ?? ''),
                    staffIds,
                  },
                ]);
              return (
                <Card key={idea.name}>
                  <View style={[layout.row, layout.wrap]}>
                    <View style={layout.badge}>
                      <Text style={layout.rate}>
                        {bonusGives({ ...idea, extraPoints: idea.extraPoints ?? 0 })}
                      </Text>
                    </View>
                    <View style={layout.details}>
                      <Text style={layout.bold}>{idea.name}</Text>
                      <Text style={layout.muted}>{idea.hint}</Text>
                    </View>
                    <Button
                      compact
                      kind="secondary"
                      label={w.add}
                      a11yLabel={w.add + ' · ' + idea.name}
                      busy={busy}
                      onPress={() => (idea.staff ? setChooseStaff(!chooseStaff) : add([]))}
                    />
                  </View>
                  {idea.staff &&
                    chooseStaff &&
                    candidates.map((person) => (
                      <Button
                        key={person.id}
                        kind="secondary"
                        label={person.name}
                        busy={busy}
                        onPress={() => add([person.id])}
                      />
                    ))}
                </Card>
              );
            })}
            <AddButton label={w.custom} onPress={() => edit(true)} disabled={busy} />
          </>
        )}
      </View>
    );
  }
  const editor = editableRuleRows(data.rules, bonusRows(data), EMPTY_BONUS, draft.rows, (rows) =>
    setDraft({ ...draft, rows }),
  );

  const validate = () => bonusToSave(editor.rows.map(({ value }) => value));
  const checked = showProblems ? validate() : null;
  const invalid = checked && !checked.ok ? checked : null;
  const errorAt = (problem: NonNullable<typeof invalid>['problem'], row?: number) =>
    invalid?.problem === problem && invalid.row === row
      ? fill(l.bonusProblem[problem], { n: String((row ?? 0) + 1) })
      : undefined;

  function save() {
    return persist(editor.rows.map(({ value }) => value));
  }
  return (
    <Card>
      {editor.rows.map(({ key, value: row }, i) => {
        if (draft.custom && key.startsWith('saved:') && invalid?.row !== i) return null;
        const n = { n: String(i + 1) };
        return (
          <View key={key} style={styles.item}>
            <Text style={styles.label}>{fill(l.bonusName, n)}</Text>
            <FormField
              editable={!busy}
              error={errorAt('name', i)}
              accessibilityLabel={fill(l.bonusName, n)}
              value={row.name}
              maxLength={60}
              onChangeText={(name) => editor.change(key, { name })}
              style={styles.input}
            />
            <View style={styles.row}>
              <Labeled
                editable={!busy}
                error={errorAt('multiplier', i) || errorAt('nothing', i)}
                label={fill(l.bonusMultiplier, n)}
                value={row.multiplier}
                onChange={(multiplier) => editor.change(key, { multiplier })}
              />
              <Labeled
                editable={!busy}
                error={errorAt('extra', i)}
                label={fill(l.bonusExtra, n)}
                value={row.extraPoints}
                onChange={(extraPoints) => editor.change(key, { extraPoints })}
              />
            </View>
            <Text style={styles.label}>{l.bonusDays}</Text>
            <View style={styles.row}>
              {WEEKDAYS.map((d) => (
                <Chip
                  disabled={busy}
                  key={d}
                  label={shortWeekday(d, locale)}
                  on={row.weekdays.includes(d)}
                  onPress={() => editor.change(key, { weekdays: toggled(row.weekdays, d) })}
                />
              ))}
            </View>
            {staff.length > 0 ? (
              <>
                <Text style={styles.label}>{l.bonusStaff}</Text>
                <View>
                  {staff.map((s) => (
                    <Choice
                      key={s.id}
                      disabled={busy}
                      label={s.name}
                      checked={row.staffIds.includes(s.id)}
                      select={() => editor.change(key, { staffIds: toggled(row.staffIds, s.id) })}
                    />
                  ))}
                </View>
              </>
            ) : null}
            <Labeled
              editable={!busy}
              error={errorAt('within', i)}
              label={fill(l.bonusWithin, n)}
              value={row.withinDays}
              onChange={(withinDays) => editor.change(key, { withinDays })}
            />
            <View style={styles.row}>
              <Button
                kind="link"
                label={fill(l.bonusRemove, n)}
                disabled={busy}
                onPress={() => editor.remove(key)}
              />
            </View>
          </View>
        );
      })}
      {editor.rows.length < MAX_BONUS_RULES ? (
        <Button kind="secondary" label={l.bonusAdd} disabled={busy} onPress={editor.add} />
      ) : null}
      <FieldError message={errorAt('tooMany')} />
      {message}
      <View style={styles.row}>
        <Button label={l.bonusSave} busy={busy} onPress={save} />
        <Button
          kind="secondary"
          label={l.cancel}
          disabled={busy}
          onPress={() => {
            setDraft(null);
            setShowProblems(false);
            setNote(null);
          }}
        />
      </View>
    </Card>
  );
}

function Labeled(props: {
  editable: boolean;
  label: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <View style={styles.labeled}>
      <Text style={styles.label}>{props.label}</Text>
      <FormField
        editable={props.editable}
        error={props.error}
        accessibilityLabel={props.label}
        value={props.value}
        onChangeText={props.onChange}
        keyboardType="number-pad"
        style={styles.input}
      />
    </View>
  );
}

function Chip(props: { disabled: boolean; label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      aria-pressed={props.on}
      disabled={props.disabled}
      accessibilityState={{ selected: props.on, disabled: props.disabled }}
      onPress={props.onPress}
      style={[styles.chip, props.on && styles.chipOn]}
    >
      <Text style={[styles.chipText, props.on && { color: colors.card }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  item: { gap: 6, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  labeled: { gap: 4, flex: 1, minWidth: 130 },
  text: { fontSize: 15, color: colors.ink },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  muted: { color: colors.muted, fontSize: 15 },
  info: { color: colors.success, fontSize: 15 },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  chip: {
    ...chipStyles.button,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { ...chipStyles.label, fontSize: 15, color: colors.ink },
});
