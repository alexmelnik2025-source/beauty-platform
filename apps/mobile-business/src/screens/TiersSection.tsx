import { FieldError, FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale, LoyaltyTiers } from '../api';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { MAX_TIERS, tierRows, tiersToSave, type TierRow } from '../tiers';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { editableRuleRows, type RuleRowChanges } from './BonusRulesSection';
import type { SalonChoice } from './SalonsScreen';

/**
 * Task 345: "Poziomy klientów" in "Program lojalnościowy" (owners and managers): the tiers with
 * their thresholds and discounts, and "Zmień poziomy" — counted from visits or the amount paid,
 * over how many days, and up to 8 rows (name, from, discount). Saved as a whole list.
 */
export function TiersSection(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
}) {
  const { api, t, salon } = props;
  const l = t.loyalty;
  const [data, setData] = useState<LoyaltyTiers | null>(null);
  const [draft, setDraft] = useFormDraft<{
    session: symbol;
    basis?: LoyaltyTiers['basis'];
    period?: string;
    rows: RuleRowChanges<TierRow>;
  } | null>('loyaltyTiers.form', null);
  const [showProblems, setShowProblems] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    api.loyaltyTiers(salon.orgId).then(
      (d) => alive && setData(d),
      (e: unknown) => alive && setNote({ text: errorText(e, t), bad: true }),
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
  const money = (grosze: number) => formatPrice(grosze, salon.currency, props.locale);

  const message = note ? (
    note.bad ? (
      <ErrorText>{note.text}</ErrorText>
    ) : (
      <Text role="status" style={styles.info}>
        {note.text}
      </Text>
    )
  ) : null;

  if (!draft) {
    return (
      <Card>
        <Text style={styles.muted}>{l.tiersHint}</Text>
        {data.tiers.length === 0 ? (
          <Text style={styles.text}>{l.tiersNone}</Text>
        ) : (
          <>
            {data.tiers.map((tier) => (
              <Text key={tier.id} style={styles.text}>
                {tier.name} ·{' '}
                {data.basis === 'spend'
                  ? fill(l.tierFromSpend, { amount: money(tier.threshold) })
                  : fill(l.tierFromVisits, { count: String(tier.threshold) })}
                {tier.discountPercent > 0 ? ` · −${tier.discountPercent}%` : ''}
              </Text>
            ))}
            <Text style={styles.muted}>
              {fill(l.tierPeriodLine, { days: String(data.periodDays) })}
            </Text>
          </>
        )}
        {message}
        <Button
          kind="secondary"
          label={l.tiersChange}
          onPress={() => {
            setNote(null);
            setDraft({ session: Symbol(), rows: {} });
          }}
        />
      </Card>
    );
  }

  const basis = draft.basis ?? data.basis;
  const period = draft.period ?? String(data.periodDays);
  const editor = editableRuleRows(
    data.tiers,
    tierRows(data),
    { name: '', threshold: '', discountPercent: '0' },
    draft.rows,
    (rows) => setDraft({ ...draft, rows }),
  );

  const validate = () =>
    tiersToSave(
      basis,
      period,
      editor.rows.map(({ value }) => value),
    );
  const checked = showProblems ? validate() : null;
  const invalid = checked && !checked.ok ? checked : null;
  const errorAt = (problem: NonNullable<typeof invalid>['problem'], row?: number) =>
    invalid?.problem === problem && invalid.row === row
      ? fill(l.tiersProblem[problem], { n: String((row ?? 0) + 1) })
      : undefined;

  const { session } = draft;

  async function save() {
    const checked = validate();
    setShowProblems(!checked.ok);
    if (!checked.ok) return;
    setBusy(true);
    try {
      setData(await api.saveLoyaltyTiers(salon.orgId, checked.save));
      setDraft((current) => (current?.session === session ? null : current));
      setNote({ text: l.tiersSaved, bad: false });
    } catch (e) {
      setNote({ text: errorText(e, t), bad: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <View style={styles.row}>
        <Chip
          disabled={busy}
          label={l.tierBasisVisits}
          on={basis === 'visits'}
          onPress={() => setDraft({ ...draft, basis: 'visits' })}
        />
        <Chip
          disabled={busy}
          label={l.tierBasisSpend}
          on={basis === 'spend'}
          onPress={() => setDraft({ ...draft, basis: 'spend' })}
        />
      </View>
      <Text style={styles.label}>{l.tierPeriod}</Text>
      <FormField
        editable={!busy}
        error={errorAt('period')}
        accessibilityLabel={l.tierPeriod}
        value={period}
        onChangeText={(period) => setDraft({ ...draft, period })}
        keyboardType="number-pad"
        style={styles.input}
      />
      {editor.rows.map(({ key, value: row }, i) => {
        const n = { n: String(i + 1) };
        return (
          <View key={key} style={styles.tier}>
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
            <View style={styles.row}>
              <FormField
                editable={!busy}
                error={errorAt('threshold', i) || errorAt('same', i)}
                accessibilityLabel={
                  basis === 'spend'
                    ? fill(l.tierThresholdSpend, { ...n, currency: salon.currency })
                    : fill(l.tierThresholdVisits, n)
                }
                placeholder={
                  basis === 'spend'
                    ? fill(l.tierThresholdSpend, { ...n, currency: salon.currency })
                    : fill(l.tierThresholdVisits, n)
                }
                placeholderTextColor={colors.placeholder}
                value={row.threshold}
                keyboardType={basis === 'spend' ? 'decimal-pad' : 'number-pad'}
                onChangeText={(threshold) => editor.change(key, { threshold })}
                style={[styles.input, styles.grow]}
              />
              <FormField
                editable={!busy}
                error={errorAt('discount', i)}
                accessibilityLabel={fill(l.tierDiscount, n)}
                placeholder={fill(l.tierDiscount, n)}
                placeholderTextColor={colors.placeholder}
                value={row.discountPercent}
                keyboardType="number-pad"
                onChangeText={(discountPercent) => editor.change(key, { discountPercent })}
                style={[styles.input, styles.grow]}
              />
            </View>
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
      {editor.rows.length < MAX_TIERS ? (
        <Button kind="secondary" label={l.tierAdd} disabled={busy} onPress={editor.add} />
      ) : null}
      <FieldError message={errorAt('tooMany')} />
      {message}
      <View style={styles.row}>
        <Button label={l.tiersSave} busy={busy} onPress={save} />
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
      <Text style={[styles.chipText, props.on && { color: '#fff' }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  tier: { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.line },
  grow: { flex: 1, minWidth: 120 },
  text: { fontSize: 15, color: colors.ink },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  muted: { color: colors.muted, fontSize: 15 },
  info: { color: '#2e7d32', fontSize: 15 },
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
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 15, color: colors.ink },
});
