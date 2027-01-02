import { FieldError, FormField } from '../formFields';
import { currencySign } from '../money';
import { useFormDraft } from '../formDrafts';
import { loyaltySections, useLoyaltyLoad } from './useLoyaltyLoad';
import { useRef, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type LoyaltyTiers } from '../api';
import { inCurrencies, loyaltyMoney } from '../loyalty';
import { loyaltyCount, loyaltyWords } from '../loyaltyWords';
import {
  LoyaltySaveError,
  AddButton,
  Segments,
  Setting,
  styles as layout,
} from './LoyaltyControls';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { MAX_TIERS, tierExample, tierRows, tiersToSave, timesText, type TierRow } from '../tiers';
import { tierWords } from '../tierWords';
import { TierTimes } from './TierTimes';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { editableRuleRows, type RuleRowChanges } from './BonusRulesSection';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

function completeTiers(data: LoyaltyTiers) {
  return (
    (data?.basis === 'visits' || data?.basis === 'spend') &&
    Number.isInteger(data.periodDays) &&
    Array.isArray(data.tiers) &&
    data.tiers.every(
      (row) =>
        typeof row?.id === 'string' &&
        typeof row.name === 'string' &&
        Number.isInteger(row.threshold) &&
        Number.isInteger(row.discountPercent),
    )
  );
}

type TiersProps = {
  /** The currencies of the company's branches, when they are known. */
  currencies?: readonly string[];
  /** The program's general cashback, for the example. */
  cashback?: number;
  open: boolean;
  onOpen: () => void;
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
};

export function TiersSection(props: TiersProps) {
  const { orgId, locationId } = props.salon;
  return <TiersEditor key={JSON.stringify([orgId, locationId])} {...props} />;
}

function TiersEditor(props: TiersProps) {
  const { api, t, salon } = props;
  const currencies = props.currencies ?? [salon.currency];
  const l = t.loyalty;
  const w = loyaltyWords[props.locale];
  const [editing, setEditing] = useState<string[]>([]);
  const { data, commit, notice, refresh, blocked } = useLoyaltyLoad(
    loyaltySections(api, salon).tiers,
    t,
    l.tiers,
  );
  const [draft, setDraft, clearSubmitted] = useFormDraft<{
    basis?: LoyaltyTiers['basis'];
    period?: string;
    rows: RuleRowChanges<TierRow>;
  } | null>(`loyaltyTiers.form.${salon.orgId}.${salon.locationId}`, null);
  const [showProblems, setShowProblems] = useState(false);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const { width, fontScale } = useWindowDimensions();
  const stacked = width / fontScale < 240;

  if (data != null && !completeTiers(data))
    return (
      <Card>
        <Text style={layout.bold}>{l.tiers}</Text>
        {notice ?? (
          <>
            <ErrorText>{t.error.generic}</ErrorText>
            <Button
              kind="secondary"
              label={t.day.refresh}
              a11yLabel={t.day.refresh + ' · ' + l.tiers}
              onPress={refresh}
            />
          </>
        )}
      </Card>
    );
  if (!data)
    return (
      <Card>
        <Text style={layout.bold}>{l.tiers}</Text>
        {notice}
      </Card>
    );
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
      <LoyaltySaveError message={note.text} offline={t.offline.title} />
    ) : (
      <Text role="status" style={styles.info}>
        {note.text}
      </Text>
    )
  ) : null;

  const current = draft ?? { rows: {} };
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

  async function save() {
    if (pending.current || blocked) return;
    const checked = validate();
    setShowProblems(!checked.ok);
    if (!checked.ok) return setNote(null);
    pending.current = true;
    setBusy(true);
    try {
      const request = api.saveLoyaltyTiers(salon.orgId, checked.save).then((saved) => {
        if (!completeTiers(saved)) throw new ApiError(502, 'Incomplete tiers response');
        return saved;
      });
      if (!(await commit(request))) return;
      clearSubmitted();
      setEditing([]);
      setNote({ text: l.tiersSaved, bad: false });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setNote({ text: l.conflict, bad: true });
        refresh();
      } else setNote({ text: errorText(e, t) || t.offline.title, bad: true });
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
      ? fill(l.tierFromSpend, {
          amount: inCurrencies(currencies, (currency) =>
            loyaltyMoney(value / 100, currency, props.locale),
          ),
        })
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

            // A saved amount can contain cents. Keep it editable when switching to visits.
            const expanded =
              editing.includes(key) ||
              !!draft?.rows[key] ||
              invalid?.row === i ||
              (basis === 'visits' && !/^\d+$/.test(row.threshold));
            const from = expanded
              ? ''
              : threshold(
                  basis === 'spend'
                    ? Math.round(Number(row.threshold.replace(',', '.')) * 100)
                    : Number(row.threshold),
                );
            const times = row.bonusTenths ?? 10;
            const discount = [
              times > 10 && timesText(times),
              (Number(row.discountPercent) ? '−' : '') + (row.discountPercent || '0') + '%',
            ]
              .filter(Boolean)
              .join(' · ');
            if (!expanded)
              return (
                <Pressable
                  key={key}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={[row.name, from, discount].join(' · ')}
                  onPress={() => setEditing([...editing, key])}
                  style={[layout.row, layout.line, stacked && styles.stacked]}
                >
                  <View
                    style={{
                      backgroundColor: [
                        colors.tierBronze,
                        colors.tierSilver,
                        colors.tierGold,
                        colors.ink,
                      ][Math.min(i, 3)],
                      alignSelf: 'center',
                      minWidth: 40,
                      minHeight: 40,
                      borderRadius: 20,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={[layout.bold, i >= 3 && layout.white]}>
                      {Array.from(row.name)[0]}
                    </Text>
                  </View>
                  <View style={stacked ? undefined : layout.flex}>
                    <Text style={layout.bold}>{row.name}</Text>
                    <Text style={layout.muted}>{from}</Text>
                  </View>
                  <Text style={layout.rate}>{discount}</Text>
                </Pressable>
              );
            const thresholdLabel =
              basis === 'spend'
                ? fill(l.tierThresholdSpend, {
                    ...n,
                    currency: inCurrencies(currencies, currencySign),
                  })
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
                <Text style={styles.label}>{tierWords[props.locale].more}</Text>
                <TierTimes
                  value={row.bonusTenths ?? 10}
                  locale={props.locale}
                  tier={row.name || fill(l.tierName, n)}
                  disabled={busy}
                  onChange={(bonusTenths) => editor.change(key, { bonusTenths })}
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
                <TierCost
                  locale={props.locale}
                  currency={salon.currency}
                  cashback={props.cashback ?? 5}
                  row={row}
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
      {notice}
      <View style={{ gap: 8 }}>
        <Button label={l.tiersSave} busy={busy} disabled={blocked} onPress={save} />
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

/** "Wizyta za 220 zł": what the client pays and gets, and what both cost the salon. */
function TierCost({
  locale,
  currency,
  cashback,
  row,
}: {
  locale: Locale;
  currency: string;
  cashback: number;
  row: TierRow;
}) {
  const w = tierWords[locale];
  const discount = Number(row.discountPercent || 0);
  if (!Number.isInteger(discount) || discount < 0 || discount > 100) return null;
  const price = 22_000;
  const example = tierExample(price, discount, cashback, row.bonusTenths ?? 10);
  const money = (grosze: number) => loyaltyMoney(grosze / 100, currency, locale);
  return (
    <View style={{ gap: 6 }}>
      <View style={[layout.example, { gap: 6 }]}>
        <Text style={layout.bold}>{fill(w.visit, { price: money(price) })}</Text>
        {(
          [
            [w.pays, money(example.pays)],
            [w.earns, money(example.earns)],
            [
              w.cost,
              `${money(example.cost)} · ${fill(w.share, { percent: `${example.percent}%` })}`,
            ],
          ] as const
        ).map(([label, value]) => (
          <View key={label} style={[layout.row, layout.wrap]}>
            <Text style={[layout.text, layout.details]}>{label}</Text>
            <Text style={[layout.bold, { maxWidth: '100%' }]}>{value}</Text>
          </View>
        ))}
      </View>
      <Text style={layout.muted}>{w.note}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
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
}));
