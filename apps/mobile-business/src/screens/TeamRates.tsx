import {
  readRates,
  saveRates,
  shareRate,
  type RateRule,
  type TeamRatesData,
} from '../rateStepsApi';
import { currencySign, moneyLocale } from '../money';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { ApiError, type BusinessApi, type Locale } from '../api';
import { withNetworkTimeout } from './HistoryScreen';
import {
  commissionChanges,
  currentRule,
  forPeople,
  ruleNotes,
  samePlan,
  sameRule,
  parsePercent,
  parseSteps,
  serviceRateLabel,
  type StepDraft,
  percentInput,
  percentText,
  rateFields,
  type RateDraft,
} from '../commissions';
import { money, RateProgress, RateSteps } from './RateSteps';
import { rateStepWords } from './rateStepWords';
import { amountDigits } from '../day';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { FormScrollView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { chipStyles } from './chipStyles';
import { commissionsCache, requireSavedRate } from './CommissionsSection';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type Rate = keyof RateDraft;
type Props = {
  hasPlans: boolean;
  person: TeamRatesData['staff'][number];
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  onSaved: (result: TeamRatesData) => void;
  /** Everybody's rates, to give the same rule to others. */
  team?: TeamRatesData['staff'];
  /** The rule was saved for `count` specialists, this one included. */
  onShared?: (count: number) => void;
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
          <RateSheet
            key={JSON.stringify([salon.orgId, salon.locationId, person.staffId])}
            {...props}
            large={large}
            initial={editing}
            close={() => edit(null)}
          />
        )}
      </Card>
    </>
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
  team = [],
  onShared,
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
  const mounted = useRef(true);
  const scroll = useRef<ScrollViewInstance>(null);
  const [choosing, setChoosing] = useState(false);
  const [picked, pick] = useState<string[]>([]);
  // The rates of the whole team did not save: said next to the button, not at one field.
  const [problem, setProblem] = useState('');
  const [opened] = useState(person);
  const others = person.active
    ? team.filter((row) => row.active && row.staffId !== person.staffId)
    : [];
  const chosen = others.filter((row) => picked.includes(row.staffId));
  const everyone = chosen.length === others.length;
  const choosePeople = (ids: string[]) => {
    pick(ids);
    setProblem('');
  };
  const result = commissionChanges(person, draft);
  const fields = services
    ? (['commissionPercent'] as const)
    : person.ratePlan || others.length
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
  const percent = parsePercent(draft[initial]);
  /** What the others get; an empty services field never takes their percent away. */
  const rule: RateRule | undefined =
    services && stepped
      ? parsed.steps && { ratePlan: { steps: parsed.steps, wholeMonth: whole } }
      : services
        ? percent != null
          ? { commissionPercent: percent }
          : undefined
        : percent !== undefined
          ? { productCommissionPercent: percent ?? 0 }
          : undefined;
  const changedHere = !sameRule(currentRule(opened, services), currentRule(person, services));
  const notes = rule
    ? ruleNotes(changedHere ? [person, ...chosen] : chosen, rule, locale, w, (amount) =>
        money(amount, { locale, currency: salon.currency }),
      )
    : [];
  const dismiss = () => {
    if (!writing.current) close();
  };
  function showInvalid(field: Rate) {
    if (services && stepped) attempt(true);
    else setError({ field, message: t.reports.commissionInvalid });
    // The button stays in place while the field may be scrolled away.
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  async function share(rule: RateRule) {
    const people = [person, ...chosen];
    writing.current = true;
    setBusy(true);
    setProblem('');
    // Nothing is known to be saved until the answer: other screens must read again.
    commissionsCache.clear(salon);
    try {
      let updated: TeamRatesData;
      try {
        updated = await withNetworkTimeout(
          shareRate(
            api,
            salon,
            rule,
            people.map((row) => ({ staffId: row.staffId, before: currentRule(row, services) })),
          ),
        );
        for (const { staffId } of people) requireSavedRate(updated, staffId, rule);
      } catch (e) {
        if (!mounted.current) return;
        // Either the answer was lost, or somebody else changed the team: show what is stored now.
        updated = await withNetworkTimeout(readRates(api, salon)).catch(() => {
          throw e;
        });
        const rows = people.map(({ staffId }) => requireSavedRate(updated, staffId, rule, 'read'));
        const applied = rows.every((row) => sameRule(currentRule(row, services), rule));
        const refused =
          e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408;
        if (refused || !applied) {
          if (!mounted.current) return;
          onSaved(updated);
          throw e;
        }
      }
      if (!mounted.current) return;
      commissionsCache.set(salon, updated);
      onSaved(updated);
      close();
      onShared?.(people.length);
    } catch (e) {
      if (!mounted.current) return;
      const code = e instanceof ApiError ? e.code : '';
      setProblem(
        code === 'COMMISSION_CHANGED'
          ? w.changed
          : code === 'STAFF_INACTIVE' || code === 'NOT_FOUND'
            ? w.team
            : errorText(e, t) || t.error.network,
      );
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function save() {
    if (writing.current || salon.role !== 'owner') return;
    if (chosen.length) return rule ? share(rule) : showInvalid(initial);
    if (services && stepped && parsed.error) return showInvalid(initial);
    if (!(services && stepped) && result.invalid) return showInvalid(result.invalid);
    if (!change) return;
    writing.current = true;
    setBusy(true);
    setError(undefined);
    commissionsCache.clear(salon);
    try {
      let updated: TeamRatesData;
      try {
        updated = await withNetworkTimeout(saveRates(api, salon, person.staffId, change, hasPlans));
        requireSavedRate(updated, person.staffId, change);
      } catch (e) {
        if (!mounted.current) return;
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408) throw e;
        // A missing response does not tell us whether the server applied the change.
        commissionsCache.clear(salon);
        updated = await withNetworkTimeout(readRates(api, salon));
        // Keep the draft if only unrelated rates changed. A competing edit to the
        // same rate must be shown before the owner can overwrite it.
        const current = requireSavedRate(updated, person.staffId, change, 'read');
        const servicesUnchanged =
          !('ratePlan' in change || 'commissionPercent' in change) ||
          (current.commissionPercent === person.commissionPercent &&
            samePlan(current.ratePlan, person.ratePlan));
        const productsUnchanged =
          !('productCommissionPercent' in change) ||
          (current.productCommissionPercent ?? 0) === (person.productCommissionPercent ?? 0);
        if (servicesUnchanged && productsUnchanged) throw e;
      }
      if (!mounted.current) return;
      commissionsCache.set(salon, updated);
      onSaved(updated);
      close();
    } catch (e) {
      if (!mounted.current) return;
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
      if (mounted.current) setBusy(false);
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
        <View
          style={styles.sheet}
          ref={(node) => {
            mounted.current = node !== null;
          }}
        >
          <FormScrollView ref={scroll} contentContainerStyle={styles.content}>
            <View style={styles.handle} />
            <Text role="heading" style={styles.title}>
              {services
                ? fill(w.title, { name: person.displayName })
                : fields.length === 1
                  ? fill(w.productsTitle, { name: person.displayName })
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
                      stepped === on && { backgroundColor: colors.accent },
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
                    <Text style={[styles.modeLabel, stepped === on && { color: colors.onAccent }]}>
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
                choosing={choosing}
                openChoice={() => setChoosing(true)}
                choose={(all) => {
                  choose(all);
                  setChoosing(false);
                }}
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
                              if (error?.field === field) setError(undefined);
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
            {others.length > 0 && (
              <View style={styles.others}>
                <Text role="heading" aria-level={2} style={styles.name}>
                  {w.others}
                </Text>
                <View style={styles.chips}>
                  <Chip
                    label={w.everyone}
                    on={everyone}
                    busy={busy}
                    onPress={() => choosePeople(everyone ? [] : others.map((row) => row.staffId))}
                  />
                  {others.map(({ staffId, displayName }) => {
                    const on = picked.includes(staffId);
                    return (
                      <Chip
                        key={staffId}
                        label={displayName}
                        on={on}
                        busy={busy}
                        onPress={() =>
                          choosePeople(
                            on ? picked.filter((id) => id !== staffId) : [...picked, staffId],
                          )
                        }
                      />
                    );
                  })}
                </View>
                {(chosen.length > 0 || changedHere) && (
                  <View style={styles.example} testID="rate-notes">
                    {[...notes, services ? w.productsStay : w.servicesStay].map((note, i) => (
                      <Text key={i} style={styles.caption}>
                        {note}
                      </Text>
                    ))}
                  </View>
                )}
              </View>
            )}
          </FormScrollView>
          <View style={styles.footer}>
            <ErrorText>{problem}</ErrorText>
            <Button
              label={
                chosen.length
                  ? forPeople(w.save, chosen.length + 1, locale)
                  : t.reports.commissionSave
              }
              busy={busy}
              disabled={!chosen.length && unchanged}
              onPress={() => void save()}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Chip(props: { label: string; on: boolean; busy: boolean; onPress: () => void }) {
  const { label, on, busy } = props;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled: busy }}
      disabled={busy}
      style={[chipStyles.button, styles.chip, on && styles.chipOn]}
      onPress={props.onPress}
    >
      <Text style={[chipStyles.label, styles.chipText, on && { color: colors.onAccent }]}>
        {on ? '✓ ' + label : label}
      </Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  others: { gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 15, fontWeight: '600', color: colors.ink },
  footer: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 32, gap: 8 },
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
  content: { padding: 16, paddingTop: 10, paddingBottom: 8, gap: 16 },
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
}));
