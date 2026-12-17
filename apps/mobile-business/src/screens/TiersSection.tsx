import { FieldError, FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale, LoyaltyTiers } from '../api';
import { loyaltyMoney } from '../loyalty';
import { loyaltyCount, loyaltyWords } from '../loyaltyWords';
import { AddButton, Segments, Setting, styles as layout } from './LoyaltyControls';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { MAX_TIERS, tierRows, tiersToSave, type TierRow } from '../tiers';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { editableRuleRows, type RuleRowChanges } from './BonusRulesSection';
import type { SalonChoice } from './SalonsScreen';

export function TiersSection(props: {
  open: boolean;
  onOpen: () => void;
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
}) {
  const { api, t, salon } = props;
  const l = t.loyalty;
  const w = loyaltyWords[props.locale];
  const [editing, setEditing] = useState<string[]>([]);
  const [data, setData] = useState<LoyaltyTiers | null>(null);
  const [draft, setDraft] = useFormDraft<{
    session: symbol;
    basis?: LoyaltyTiers['basis'];
    period?: string;
    rows: RuleRowChanges<TierRow>;
  } | null>('loyaltyTiers.form', null);
  const [showProblems, setShowProblems] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    api.loyaltyTiers(salon.orgId).then(
      (d) => alive && setData(d),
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
        label={l.tiers}
        value={loyaltyCount(props.locale, 'tiers', data.tiers.length)}
        onPress={props.onOpen}
      />
    );
  const money = (value: number) => loyaltyMoney(value, salon.currency, props.locale);

  const message = note ? (
    note.bad ? (
      <ErrorText>{note.text}</ErrorText>
    ) : (
      <Text role="status" style={styles.info}>
        {note.text}
      </Text>
    )
  ) : null;

  const current = draft ?? { session: Symbol(), rows: {} };
  const basis = draft?.basis ?? data.basis;
  const period = draft?.period ?? String(data.periodDays);
  const editor = editableRuleRows(
    data.tiers,
    tierRows(data),
    { name: '', threshold: '', discountPercent: '0' },
    current.rows,
    (rows) => setDraft({ ...current, rows }),
  );

  const validate = () =>
    tiersToSave(
      basis,
      period,
      editor.rows.map(({ value }) => value),
    );
  const sample = validate();
  const checked = showProblems ? sample : null;
  const invalid = checked && !checked.ok ? checked : null;
  const errorAt = (problem: NonNullable<typeof invalid>['problem'], row?: number) =>
    invalid?.problem === problem && invalid.row === row
      ? fill(l.tiersProblem[problem], { n: String((row ?? 0) + 1) })
      : undefined;

  const { session } = current;

  async function save() {
    if (pending.current) return;
    const checked = validate();
    setShowProblems(!checked.ok);
    if (!checked.ok) return setNote(null);
    pending.current = true;
    setBusy(true);
    try {
      setData(await api.saveLoyaltyTiers(salon.orgId, checked.save));
      setDraft((current) => (current?.session === session ? null : current));
      setEditing([]);
      setNote({ text: l.tiersSaved, bad: false });
    } catch (e) {
      const text = errorText(e, t);
      setNote(text ? { text, bad: true } : null);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const example = sample.ok
    ? [...sample.save.tiers].sort((a, b) => b.discountPercent - a.discountPercent)[0]
    : undefined;
  const threshold = (value: number) =>
    basis === 'spend'
      ? fill(l.tierFromSpend, { amount: money(value / 100) })
      : fill(l.tierFromVisits, { count: String(value) });
  return (
    <View style={{ gap: 12 }}>
      <Text style={layout.muted}>{w.tierHint}</Text>
      <Text style={layout.caption}>{w.basis}</Text>
      <Segments
        labels={[w.visits, w.amount]}
        second={basis === 'spend'}
        disabled={busy}
        select={(spend) => setDraft({ ...current, basis: spend ? 'spend' : 'visits' })}
      />
      <Text style={styles.label}>{l.tierPeriod}</Text>
      <FormField
        editable={!busy}
        error={errorAt('period')}
        accessibilityLabel={l.tierPeriod}
        value={period}
        onChangeText={(period) => setDraft({ ...current, period })}
        keyboardType="number-pad"
        style={styles.input}
      />
      {editor.rows.length === 0 ? <Text style={layout.muted}>{l.tiersNone}</Text> : null}
      {editor.rows.length > 0 && (
        <Card>
          {editor.rows.map(({ key, value: row }, i) => {
            const n = { n: String(i + 1) };

            const expanded = editing.includes(key) || key.startsWith('new:') || invalid?.row === i;
            const from = threshold(
              basis === 'spend'
                ? Math.round(Number(row.threshold.replace(',', '.')) * 100)
                : Number(row.threshold),
            );
            const discount =
              (Number(row.discountPercent) ? '−' : '') + (row.discountPercent || '0') + '%';
            if (!expanded)
              return (
                <Pressable
                  key={key}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={[row.name, from, discount].join(' · ')}
                  onPress={() => setEditing([...editing, key])}
                  style={[layout.row, layout.line]}
                >
                  <View
                    style={{
                      backgroundColor: [
                        colors.tierBronze,
                        colors.tierSilver,
                        colors.tierGold,
                        colors.ink,
                      ][Math.min(i, 3)],
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={[layout.bold, i >= 3 && layout.white]}>
                      {Array.from(row.name)[0]}
                    </Text>
                  </View>
                  <View style={layout.flex}>
                    <Text style={layout.bold}>{row.name}</Text>
                    <Text style={layout.muted}>{from}</Text>
                  </View>
                  <Text style={layout.rate}>{discount}</Text>
                </Pressable>
              );
            const thresholdLabel =
              basis === 'spend'
                ? fill(l.tierThresholdSpend, { ...n, currency: salon.currency })
                : fill(l.tierThresholdVisits, n);
            return (
              <View key={key} style={styles.tier}>
                <Text style={styles.label}>{fill(l.tierName, n)}</Text>
                <FormField
                  editable={!busy}
                  error={errorAt('name', i)}
                  accessibilityLabel={fill(l.tierName, n)}
                  placeholder={fill(l.tierName, n)}
                  placeholderTextColor={colors.placeholder}
                  value={row.name}
                  maxLength={40}
                  onChangeText={(name) => editor.change(key, { name })}
                  style={styles.input}
                />
                <Text style={styles.label}>{thresholdLabel}</Text>
                <FormField
                  editable={!busy}
                  error={errorAt('threshold', i) || errorAt('same', i)}
                  accessibilityLabel={thresholdLabel}
                  value={row.threshold}
                  keyboardType={basis === 'spend' ? 'decimal-pad' : 'number-pad'}
                  onChangeText={(threshold) => editor.change(key, { threshold })}
                  style={styles.input}
                />
                <Text style={styles.label}>{fill(l.tierDiscount, n)}</Text>
                <FormField
                  editable={!busy}
                  error={errorAt('discount', i)}
                  accessibilityLabel={fill(l.tierDiscount, n)}
                  placeholder={fill(l.tierDiscount, n)}
                  placeholderTextColor={colors.placeholder}
                  value={row.discountPercent}
                  keyboardType="number-pad"
                  onChangeText={(discountPercent) => editor.change(key, { discountPercent })}
                  style={styles.input}
                />
                <View style={styles.row}>
                  <Button
                    kind="link"
                    label={fill(l.tierRemove, n)}
                    disabled={busy}
                    onPress={() => editor.remove(key)}
                  />
                </View>
              </View>
            );
          })}
        </Card>
      )}
      {example && (
        <Text style={layout.example}>
          {fill(w.tierExample, {
            name: example.name,
            threshold: threshold(example.threshold),
            price: money(100),
            paid: money(100 - example.discountPercent),
          })}
        </Text>
      )}
      {editor.rows.length < MAX_TIERS ? (
        <AddButton label={l.tierAdd} disabled={busy} onPress={editor.add} />
      ) : null}
      <FieldError message={errorAt('tooMany')} />
      {message}
      <View style={{ gap: 8 }}>
        <Button label={l.tiersSave} busy={busy} onPress={save} />
        {(draft || editing.length > 0) && (
          <Button
            kind="secondary"
            label={l.cancel}
            disabled={busy}
            onPress={() => {
              setDraft(null);
              setEditing([]);
              setShowProblems(false);
              setNote(null);
            }}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  tier: { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.line },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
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
});
