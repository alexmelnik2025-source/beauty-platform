import { readRates, saveRates, type RatePlan, type TeamRatesData } from '../rateStepsApi';
import { currencySign, moneyLocale } from '../money';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { ApiError, type BusinessApi, type Locale } from '../api';
import { withNetworkTimeout } from './HistoryScreen';
import {
  commissionChanges,
  parsePercent,
  parseSteps,
  serviceRateLabel,
  type StepDraft,
  percentInput,
  percentText,
  rateFields,
  type RateDraft,
} from '../commissions';
import { RateProgress, RateSteps } from './RateSteps';
import { rateStepWords } from './rateStepWords';
import { amountDigits } from '../day';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { FormScrollView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, Pressable } from '../ui';
import { commissionsCache } from './CommissionsSection';
import type { SalonChoice } from './SalonsScreen';

type Rate = keyof RateDraft;
type Props = {
  hasPlans: boolean;
  person: TeamRatesData['staff'][number];
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  onSaved: (result: TeamRatesData) => void;
};

export function TeamRates(props: Props) {
  const { person, salon, t, locale } = props;
  const [editing, edit] = useState<Rate | null>(null);
  const { fontScale } = useWindowDimensions();
  // Browser text autosizing does not update React Native's fontScale.
  const [largeHeading, setLargeHeading] = useState(false);
  const large = fontScale >= 1.5 || largeHeading;
  if (salon.role === 'staff') return null;
  return (
    <>
      <RateProgress person={person} locale={locale} currency={salon.currency} />
      <Card>
        <Text
          role="heading"
          aria-level={2}
          style={styles.name}
          onLayout={
            Platform.OS === 'web'
              ? (e) => setLargeHeading(e.nativeEvent.layout.height > 28)
              : undefined
          }
        >
          {t.team.earns}
        </Text>
        {rateFields.map((field) => {
          const label = field === 'commissionPercent' ? t.team.services : t.team.products;
          const percent = person[field];
          const value =
            field === 'commissionPercent'
              ? serviceRateLabel(person, locale)
              : percent == null
                ? '—'
                : percentText(percent, locale);
          const row = (
            <>
              <Text style={[styles.label, large && { flexBasis: '100%', flexGrow: 0 }]}>
                {label}
              </Text>
              <Text style={[styles.name, large && { flexShrink: 1 }]}>{value}</Text>
            </>
          );
          return salon.role === 'owner' ? (
            <Pressable
              key={field}
              accessibilityRole="button"
              accessibilityLabel={label + ' ' + value}
              style={[styles.row, large && { flexWrap: 'wrap' }]}
              onPress={() => edit(field)}
            >
              {row}
              <Text aria-hidden style={styles.arrow}>
                ›
              </Text>
            </Pressable>
          ) : (
            <View key={field} style={[styles.row, large && { flexWrap: 'wrap' }]}>
              {row}
            </View>
          );
        })}
        {editing && salon.role === 'owner' && (
          <RateSheet {...props} large={large} initial={editing} close={() => edit(null)} />
        )}
      </Card>
    </>
  );
}

function samePlan(a?: RatePlan, b?: RatePlan) {
  if (!a || !b) return a === b;
  return (
    a.wholeMonth === b.wholeMonth &&
    a.steps.length === b.steps.length &&
    a.steps.every((step, index) => {
      const other = b.steps[index]!;
      return step.percent === other.percent && step.fromGrosze === other.fromGrosze;
    })
  );
}

function RateSheet({
  large,
  hasPlans,
  person,
  salon,
  api,
  t,
  locale,
  initial,
  close,
  onSaved,
}: Props & { large: boolean; initial: Rate; close: () => void }) {
  const [draft, setDraft] = useState({
    commissionPercent: percentInput(person.commissionPercent, locale),
    productCommissionPercent: percentInput(person.productCommissionPercent ?? 0, locale),
  });
  const w = rateStepWords[locale];
  const services = initial === 'commissionPercent';
  const [stepped, setStepped] = useState(!!person.ratePlan);
  const [whole, choose] = useState(person.ratePlan?.wholeMonth ?? true);
  const [rows, setRows] = useState<StepDraft[]>(
    () =>
      person.ratePlan?.steps.map((step) => ({
        from: String(step.fromGrosze / 100).replace('.', locale === 'en' ? '.' : ','),
        percent: percentInput(step.percent, locale),
      })) ?? [
        { from: '0', percent: draft.commissionPercent },
        { from: '', percent: '' },
      ],
  );
  const [attempted, attempt] = useState(false);
  const parsed = parseSteps(rows);
  const invalid = attempted && parsed.error;
  const [error, setError] = useState<{ field: Rate; message: string }>();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const result = commissionChanges(person, draft);
  const fields = services
    ? (['commissionPercent'] as const)
    : person.ratePlan
      ? (['productCommissionPercent'] as const)
      : rateFields;
  const change =
    services && stepped
      ? parsed.steps
        ? { ratePlan: { steps: parsed.steps, wholeMonth: whole } }
        : undefined
      : services && person.ratePlan
        ? { commissionPercent: parsePercent(draft.commissionPercent) }
        : result.change;
  const unchanged =
    change &&
    ('ratePlan' in change
      ? samePlan(person.ratePlan, change.ratePlan)
      : !Object.keys(change).length);
  const dismiss = () => {
    if (!writing.current) close();
  };
  async function save() {
    if (writing.current || salon.role !== 'owner') return;
    if (services && stepped && parsed.error) return attempt(true);
    if (!(services && stepped) && result.invalid)
      return setError({ field: result.invalid, message: t.reports.commissionInvalid });
    if (!change) return;
    writing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      let updated: TeamRatesData;
      try {
        updated = await withNetworkTimeout(saveRates(api, salon, person.staffId, change, hasPlans));
      } catch (e) {
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408) throw e;
        // A missing response does not tell us whether the server applied the change.
        commissionsCache.clear(salon);
        updated = await withNetworkTimeout(readRates(api, salon));
        // Keep the draft if only unrelated rates changed. A competing edit to the
        // same rate must be shown before the owner can overwrite it.
        const current = updated.staff.find((row) => row.staffId === person.staffId);
        if (current) {
          const servicesUnchanged =
            !('ratePlan' in change || 'commissionPercent' in change) ||
            (current.commissionPercent === person.commissionPercent &&
              samePlan(current.ratePlan, person.ratePlan));
          const productsUnchanged =
            !('productCommissionPercent' in change) ||
            (current.productCommissionPercent ?? 0) === (person.productCommissionPercent ?? 0);
          if (servicesUnchanged && productsUnchanged) throw e;
        }
      }
      commissionsCache.set(salon, updated);
      onSaved(updated);
      close();
    } catch (e) {
      commissionsCache.clear(salon);
      setError({
        field:
          services || result.change?.commissionPercent !== undefined
            ? 'commissionPercent'
            : 'productCommissionPercent',
        message: errorText(e, t) || t.error.network,
      });
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  function example(field: Rate) {
    const price = field === 'commissionPercent' ? 170 : 100;
    const label = field === 'commissionPercent' ? t.team.haircutExample : t.team.productExample;
    const rate = parsePercent(draft[field]);
    const pay = Math.round(price * (rate ?? 0));
    const amount =
      rate === undefined || (rate === null && field === 'commissionPercent')
        ? '—'
        : new Intl.NumberFormat(moneyLocale(salon.currency, locale), amountDigits(pay)).format(
            pay / 100,
          ) +
          ' ' +
          currencySign(salon.currency);
    return (
      <Text key={field} style={styles.caption}>
        {fill(label, { price: price + ' ' + currencySign(salon.currency) })}{' '}
        <Text style={styles.amount}>{amount}</Text>
      </Text>
    );
  }
  return (
    <Modal transparent animationType="slide" onRequestClose={dismiss}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={t.team.cancel}
          onPress={dismiss}
        />
        <View style={styles.sheet}>
          <FormScrollView contentContainerStyle={styles.content}>
            <View style={styles.handle} />
            <Text role="heading" style={styles.title}>
              {services
                ? fill(w.title, { name: person.displayName })
                : t.team.earns + ' ' + person.displayName}
            </Text>
            {services && (
              <View style={[styles.modes, large && { flexDirection: 'column' }]}>
                {[false, true].map((on) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: stepped === on }}
                    key={String(on)}
                    disabled={busy}
                    style={[
                      styles.mode,
                      large && { flex: 0, paddingVertical: 8 },
                      stepped === on && { backgroundColor: colors.ink },
                    ]}
                    onPress={() => {
                      if (on && !stepped && !rows[0]!.percent)
                        setRows([
                          { from: '0', percent: draft.commissionPercent },
                          ...rows.slice(1),
                        ]);
                      setStepped(on);
                      setError(undefined);
                      attempt(false);
                    }}
                  >
                    <Text style={[styles.modeLabel, stepped === on && { color: colors.card }]}>
                      {on ? w.stepped : w.fixed}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            {services && stepped ? (
              <RateSteps
                large={large}
                rows={rows}
                update={(items) => {
                  setRows(items);
                  setError(undefined);
                }}
                choose={choose}
                whole={whole}
                steps={parsed.steps}
                currency={salon.currency}
                locale={locale}
                busy={busy}
                label={t.team.services}
                error={
                  invalid
                    ? {
                        index: invalid.index,
                        field: invalid.field === 'from' ? 'from' : 'percent',
                        message:
                          invalid.field === 'from'
                            ? w.invalid
                            : invalid.field === 'higher'
                              ? w.higher
                              : t.reports.commissionInvalid,
                      }
                    : error
                      ? { index: 0, field: 'percent', message: error.message }
                      : undefined
                }
              />
            ) : (
              <>
                <View style={styles.fields}>
                  {fields.map((field) => {
                    const label = field === 'commissionPercent' ? t.team.services : t.team.products;
                    return (
                      <View key={field} style={[styles.field, large && { flexBasis: '100%' }]}>
                        {!services && <Text style={styles.caption}>{label}</Text>}
                        <View style={large && styles.inputRow}>
                          <FormField
                            accessibilityLabel={label + ' %'}
                            autoFocus={initial === field}
                            selectTextOnFocus
                            keyboardType="decimal-pad"
                            value={draft[field]}
                            editable={!busy}
                            containerStyle={large ? { flex: 1 } : undefined}
                            style={[styles.input, large && { paddingRight: 10 }]}
                            error={error?.field === field ? error.message : undefined}
                            onChangeText={(value) => {
                              setDraft((current) => ({ ...current, [field]: value }));
                              setError(undefined);
                            }}
                          />
                          <Text
                            pointerEvents="none"
                            aria-hidden
                            style={[
                              styles.suffix,
                              large && { position: 'relative', right: 0, top: 0 },
                            ]}
                          >
                            %
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
                {services ? (
                  <Text style={styles.hint}>{w.hint}</Text>
                ) : (
                  <View style={styles.example}>{fields.map(example)}</View>
                )}
              </>
            )}
            <Button
              label={t.reports.commissionSave}
              busy={busy}
              disabled={unchanged}
              onPress={() => void save()}
            />
          </FormScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modes: { backgroundColor: colors.background, padding: 4, borderRadius: 16, flexDirection: 'row' },
  mode: {
    flex: 1,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  modeLabel: { color: colors.ink, fontWeight: '700', fontSize: 16, textAlign: 'center' },
  hint: { fontSize: 15, color: colors.muted },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  label: { flex: 1, fontSize: 16, color: colors.ink },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  arrow: { fontSize: 20, color: colors.muted },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '95%',
  },
  content: { padding: 16, paddingTop: 10, paddingBottom: 32, gap: 16 },
  handle: {
    backgroundColor: colors.line,
    borderRadius: 2,
    width: 40,
    height: 4,
    alignSelf: 'center',
  },
  title: { fontSize: 21, fontWeight: '700', color: colors.ink },
  fields: { flexDirection: 'row', gap: 12, flexWrap: 'wrap' },
  field: { flexGrow: 1, flexBasis: 120, gap: 6 },
  caption: { fontSize: 15, color: colors.ink },
  input: {
    minHeight: 54,
    fontSize: 20,
    color: colors.ink,
    fontWeight: '600',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    paddingLeft: 10,
    paddingRight: 36,
  },
  inputRow: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' },
  suffix: { position: 'absolute', right: 10, top: 14, color: colors.muted, fontSize: 18 },
  example: { backgroundColor: colors.background, padding: 12, borderRadius: 14, gap: 4 },
  amount: { fontWeight: '700' },
});
