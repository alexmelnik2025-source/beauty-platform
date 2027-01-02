import { keepPlans, readRates, type RateRule, type TeamRatesData } from '../rateStepsApi';
import { useInlineError } from './SalonDraft';
import { FormCard, FormButton, FormGroup } from '../FormScrollView';
import { memo, useCallback, useContext, useRef, useState } from 'react';
import { Platform, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type SalonReport } from '../api';
import {
  commissionChanges,
  formDraft,
  serviceRateLabel,
  rateFields,
  rateSummary,
  type RateDraft,
  commissionSummary,
  percentInput,
  percentText,
} from '../commissions';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { BusinessNetworkContext, Button, colors, ErrorText } from '../ui';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { readSalonCard } from './SetupCard';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type StaffEntry = TeamRatesData['staff'][number];
function draftKey(id: string, field: keyof RateDraft) {
  return field === 'commissionPercent' ? id : `products.${id}`;
}

type RateChange = NonNullable<ReturnType<typeof commissionChanges>['change']>;

// Check the raw response before keepPlans can fill a missing rate with its old value.
export function requireSavedRate(
  data: TeamRatesData,
  id: string,
  change: RateChange | RateRule,
  source: 'write' | 'read' = 'write',
) {
  const row = data.staff.find((entry) => entry.staffId === id);
  if (
    !row ||
    row.commissionPercent === undefined ||
    ('productCommissionPercent' in change && typeof row.productCommissionPercent !== 'number') ||
    // A verification read can legitimately show a competing fixed rate.
    (source === 'write' && 'ratePlan' in change && !row.ratePlan?.steps?.length)
  )
    throw new Error('Incomplete commission response');
  return row;
}

// A lost response leaves two possible baselines. Include edits that undo a
// submitted rate, even when they match the value still shown by the form.
function pendingChanges(person: StaffEntry, draft: RateDraft, uncertain?: RateChange) {
  const result = commissionChanges(person, draft);
  if (!uncertain || result.invalid) return result;
  const applied = commissionChanges({ ...person, ...uncertain }, draft);
  return { ...result, change: { ...result.change, ...applied.change } };
}

const initialDrafts: Record<string, string> = {};
export const commissionsCache = new SalonReadCache<TeamRatesData>();

type CommissionProps = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  report: SalonReport;
  money: (hundredths: number) => string;
  onSaved: () => void;
};

export const CommissionsSection = memo(function CommissionsSection(props: CommissionProps) {
  const { t, locale, salon, report, money } = props;
  if (salon.role === 'staff' && report.scope !== 'own') return null;
  const canView = report.scope === 'location' && salon.role !== 'staff';
  return (
    <>
      {!report.series && <LegacyPayouts report={report} t={t} locale={locale} money={money} />}
      {canView && (
        <View style={{ gap: 6 }} testID="report-commissions">
          <CommissionEditor
            report={report}
            api={props.api}
            salon={salon}
            t={t}
            locale={locale}
            onSaved={props.onSaved}
          />
        </View>
      )}
    </>
  );
});

// Older reports have no payout rows and expose service commissions and tips separately.
function LegacyPayouts({
  report,
  t,
  locale,
  money,
}: Pick<CommissionProps, 'report' | 't' | 'locale' | 'money'>) {
  const r = t.reports;
  const { rows, payout } = commissionSummary(report.staff, report.tips?.staff);
  if (!rows.length) return null;
  return (
    <View style={{ gap: 6 }} testID="report-legacy-payouts">
      <Text role="heading" aria-level={2} style={styles.section}>
        {report.scope === 'own' ? r.ownPayout : r.teamPayout}
      </Text>
      {rows.map(({ id, displayName, percent, commission, tips }) => {
        const detail = fill(r.commissionRow, {
          percent: percentText(percent, locale),
          amount: money(commission),
        });
        const withTips =
          tips !== 0
            ? fill(r.payoutRow, { tips: money(tips), total: money(commission + tips) })
            : '';
        return (
          <View
            key={id}
            accessible
            role="group"
            accessibilityLabel={[displayName, detail, withTips].filter(Boolean).join(', ')}
            style={styles.summaryRow}
          >
            <Text aria-hidden style={[styles.name, styles.summaryColumn]}>
              {displayName}
            </Text>
            <View aria-hidden style={styles.summaryColumn}>
              <Text style={styles.muted}>{detail}</Text>
              {withTips ? <Text style={styles.small}>{withTips}</Text> : null}
            </View>
          </View>
        );
      })}
      <Text style={styles.name} testID="report-payout">
        {fill(r.payoutTotal, { amount: money(payout) })}
      </Text>
      <Text style={styles.small}>{r.commissionsHint}</Text>
    </View>
  );
}

function CommissionEditor({
  api,
  t,
  locale,
  salon,
  onSaved,
  report,
}: Omit<CommissionProps, 'money'>) {
  const r = t.reports;
  const canSet = salon.role === 'owner';
  const openLabel = canSet ? r.commissionsSet : r.commissionsView;
  const [list, setList] = useState<TeamRatesData['staff'] | null>(null);
  const [drafts, setDrafts] = useFormDraft(
    `commissions.${salon.orgId}.${salon.locationId}`,
    initialDrafts,
  );
  const lifetime = useScreenLifetime(salon);
  const pending = useRef(false);
  const [uncertain, setUncertain] = useState<Record<string, RateChange>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [saved, setSaved] = useState('');
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
  const [error, setError] = useState('');

  const [fieldError, setFieldError] = useState<{ staffId: string; message: string } | null>(null);

  const clearStaffDraft = useCallback(
    (staffId: string, submitted: string | undefined) => {
      if (submitted === undefined) return;
      setDrafts((current) => {
        // A save can finish after the editor was reopened with another value.
        if (current[staffId] !== submitted) return current;
        const remaining = { ...current };
        delete remaining[staffId];
        return remaining;
      });
    },
    [setDrafts],
  );

  const edit = useCallback(
    (staffId: string, text: string) => {
      setFieldError((current) => (current?.staffId === staffId ? null : current));
      setSaved('');
      setDrafts((current) => ({ ...current, [staffId]: text }));
    },
    [setDrafts],
  );

  const cancel = useCallback(
    (staffId: string, submitted: string | undefined) => {
      setFieldError((current) => (current?.staffId === staffId ? null : current));
      clearStaffDraft(staffId, submitted);
      setError('');
    },
    [clearStaffDraft],
  );

  const open = async () => {
    if (pending.current) return;
    if (list) {
      setError('');
      setFieldError(null);
      setList(null);
      return;
    }
    const signal = lifetime.current!.signal;
    pending.current = true;
    setLoading(true);
    setError('');
    try {
      const next = await readSalonCard(commissionsCache, salon, signal, () =>
        readRates(api, salon),
      );
      if (!signal.aborted) setList(next.staff);
    } catch (e) {
      if (!signal.aborted) setError(errorText(e, t) || t.error.network);
    } finally {
      pending.current = false;
      if (!signal.aborted) setLoading(false);
    }
  };

  const save = useCallback(
    async (person: StaffEntry, draft: RateDraft) => {
      if (!canSet || pending.current) return;
      const { staffId } = person;
      const submitted = formDraft(person, draft);
      const { invalid, change } = pendingChanges(person, submitted, uncertain[staffId]);
      if (invalid) {
        setFieldError({ staffId: draftKey(staffId, invalid), message: r.commissionInvalid });
        return;
      }
      if (!Object.keys(change).length) return;
      const signal = lifetime.current!.signal;
      pending.current = true;
      setFieldError(null);
      setBusy(staffId);
      setSaved('');
      setError('');
      try {
        let updated: TeamRatesData | undefined;
        if (uncertain[staffId]) {
          // Older service-only reports expose the rate on the specialist's row.
          if (
            person.productCommissionPercent === undefined &&
            change.productCommissionPercent === undefined
          ) {
            const fresh = await withNetworkTimeout(
              api.report(salon.orgId, salon.locationId, report.to, report.to, signal),
              signal,
            );
            const row = fresh.staff.find((item) => item.id === staffId);
            if (row && row.commissionPercent === change.commissionPercent && list)
              updated = {
                staff: list.map((item) =>
                  item.staffId === staffId
                    ? { ...item, commissionPercent: row.commissionPercent }
                    : item,
                ),
              };
          } else {
            const fresh = await withNetworkTimeout(readRates(api, salon), signal);
            const row = requireSavedRate(fresh, staffId, change, 'read');
            for (const field of rateFields) {
              if (change[field] === row[field]) delete change[field];
            }
            if (!Object.keys(change).length) updated = fresh;
          }
          if (signal.aborted) return;
        }
        if (!updated) {
          const saved = await withNetworkTimeout(
            api.setCommission(salon.orgId, salon.locationId, staffId, change),
          );
          const row = requireSavedRate(saved, staffId, change);
          if (
            rateFields.some((field) => change[field] !== undefined && change[field] !== row[field])
          )
            throw new Error('Unconfirmed commission change');
          updated = keepPlans(saved, list ?? []);
        }
        for (const field of rateFields) clearStaffDraft(draftKey(staffId, field), submitted[field]);
        if (signal.aborted) {
          commissionsCache.clear(salon);
          return;
        }
        if (uncertain[staffId]) {
          setUncertain((current) => {
            const remaining = { ...current };
            delete remaining[staffId];
            return remaining;
          });
        }
        commissionsCache.set(salon, updated);
        setList(updated.staff);
        setSaved(staffId);
        onSaved();
      } catch (e) {
        // A timeout or gateway error can arrive after the write was committed.
        if (!(e instanceof ApiError) || e.status === 408 || e.status >= 500) {
          commissionsCache.clear(salon);
          // A failed verification read must not replace the original pending write.
          setUncertain((current) => ({
            ...current,
            [staffId]: { ...change, ...current[staffId] },
          }));
        }
        if (e instanceof ApiError && e.code === 'COMMISSION_STEPS_SET') {
          // The steps were set elsewhere after this form was opened: show them instead of the field.
          commissionsCache.clear(salon);
          const fresh = await withNetworkTimeout(readRates(api, salon), signal).catch(
            () => undefined,
          );
          if (fresh && !signal.aborted) {
            setList(fresh.staff);
            clearStaffDraft(draftKey(staffId, 'commissionPercent'), submitted.commissionPercent);
          }
        }
        if (!signal.aborted)
          setFieldError({
            staffId: draftKey(
              staffId,
              rateFields.find(
                (field) =>
                  change[field] !== undefined &&
                  e instanceof ApiError &&
                  e.details.some((detail) => detail.path === field),
              ) ??
                (change.commissionPercent !== undefined
                  ? 'commissionPercent'
                  : 'productCommissionPercent'),
            ),
            message: errorText(e, t) || t.error.network,
          });
      } finally {
        pending.current = false;
        if (!signal.aborted) setBusy('');
      }
    },
    [
      api,
      canSet,
      salon,
      clearStaffDraft,
      lifetime,
      onSaved,
      t,
      r.commissionInvalid,
      uncertain,
      report.to,
      list,
    ],
  );

  return (
    <>
      {!canSet && <Text style={styles.muted}>{r.commissionsReadOnly}</Text>}
      <Button
        kind="secondary"
        label={list ? r.commissionsHide : error ? t.day.refresh : openLabel}
        busy={loading}
        disabled={!!busy}
        expanded={list !== null}
        onPress={() => void open()}
      />
      {error ? <ErrorText>{inlineError(error)}</ErrorText> : null}
      {list ? (
        <View style={{ gap: 8 }} testID="commission-list">
          {list.length === 0 ? (
            <Text role="status" style={styles.muted}>
              {t.schedule.noStaff}
            </Text>
          ) : null}
          {list.map((person) =>
            !canSet ? (
              <View key={person.staffId}>
                <Text style={styles.name}>
                  {person.displayName}
                  {person.active ? '' : ' · ' + r.commissionInactive}
                </Text>
                <Text style={styles.muted}>{rateSummary(person, t, locale)}</Text>
              </View>
            ) : (
              <CommissionField
                key={person.staffId}
                person={person}
                uncertain={uncertain[person.staffId]}
                draft={drafts[person.staffId]}
                productDraft={drafts[draftKey(person.staffId, 'productCommissionPercent')]}
                productError={
                  fieldError?.staffId === draftKey(person.staffId, 'productCommissionPercent')
                    ? fieldError.message
                    : ''
                }
                message={fieldError?.staffId === person.staffId ? fieldError.message : ''}
                saved={saved === person.staffId}
                saving={busy === person.staffId}
                locked={!!busy}
                edit={edit}
                cancel={cancel}
                save={save}
                t={t}
                locale={locale}
              />
            ),
          )}
          {canSet && <Text style={styles.small}>{r.commissionsSetHint}</Text>}
        </View>
      ) : null}
    </>
  );
}

const CommissionField = memo(function CommissionField({
  person: s,
  uncertain,
  draft,
  productDraft,
  productError,
  t,
  locale,
  saving,
  saved,
  locked,
  message,
  edit,
  save,
  cancel,
}: {
  person: StaffEntry;
  uncertain: RateChange | undefined;
  draft: string | undefined;
  productDraft: string | undefined;
  productError: string;
  t: Dictionary;
  locale: Locale;
  saving: boolean;
  saved: boolean;
  locked: boolean;
  message: string;
  edit: (staffId: string, text: string) => void;
  save: (person: StaffEntry, draft: RateDraft) => void;
  cancel: (staffId: string, draft: string | undefined) => void;
}) {
  const r = t.reports;
  const submitted = formDraft(s, {
    commissionPercent: draft,
    productCommissionPercent: productDraft,
  });
  const { fontScale } = useWindowDimensions();
  const [tallInput, setTallInput] = useState(false);
  const large = fontScale >= 1.5 || tallInput;
  const result = pendingChanges(s, submitted, uncertain);
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
  return (
    <FormCard>
      <Text style={styles.name}>
        {s.displayName}
        {s.active ? '' : ` · ${r.commissionInactive}`}
      </Text>
      <View style={styles.row}>
        {rateFields.map((field) => {
          const services = field === 'commissionPercent';
          const label = (services ? r.commissionServices : r.commissionProducts) + ' %';
          const key = draftKey(s.staffId, field);
          const error = services ? message : productError;
          const errorId = `commission-error-${key}`;
          return (
            <FormGroup key={field} style={[styles.percentField, large && { width: '100%' }]}>
              <Text style={styles.muted}>{label}</Text>
              {services && s.ratePlan ? (
                <Text style={styles.range}>{serviceRateLabel(s, locale)}</Text>
              ) : (
                <TextInput
                  accessibilityLabel={`${label} — ${s.displayName}`}
                  placeholder={r.commissionNone}
                  placeholderTextColor={colors.placeholder}
                  keyboardType="decimal-pad"
                  editable={!saving}
                  value={
                    submitted[field] ??
                    percentInput(
                      services ? s.commissionPercent : (s.productCommissionPercent ?? 0),
                      locale,
                    )
                  }
                  aria-invalid={!!error}
                  accessibilityHint={error || undefined}
                  aria-describedby={inlineError(error) ? errorId : undefined}
                  onChangeText={(text) => edit(key, text)}
                  onLayout={
                    Platform.OS === 'web' && !services
                      ? (e) => setTallInput(e.nativeEvent.layout.height > 48)
                      : undefined
                  }
                  style={[
                    styles.input,
                    large && { width: '100%' },
                    !!error && { borderColor: colors.danger },
                  ]}
                />
              )}
              {inlineError(error) ? (
                <Text
                  role="alert"
                  accessibilityLiveRegion="polite"
                  nativeID={errorId}
                  style={{ color: colors.danger }}
                >
                  ! {error}
                </Text>
              ) : null}
            </FormGroup>
          );
        })}
        <FormButton
          label={r.commissionSave}
          a11yLabel={fill(r.commissionSaveFor, { name: s.displayName })}
          busy={saving}
          disabled={locked || (result.change !== undefined && !Object.keys(result.change).length)}
          onPress={() => void save(s, submitted)}
        />
        {rateFields.some((field) => submitted[field] !== undefined) ? (
          <Button
            kind="secondary"
            label={t.team.cancel}
            a11yLabel={`${t.team.cancel} — ${s.displayName}`}
            disabled={saving}
            onPress={() => {
              for (const field of rateFields) cancel(draftKey(s.staffId, field), submitted[field]);
            }}
          />
        ) : null}
      </View>
      {saved ? (
        <Text role="status" style={styles.small}>
          {r.commissionSaved}
        </Text>
      ) : null}
    </FormCard>
  );
});

const styles = themedStyles(() => ({
  section: { marginTop: 8, fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  summaryRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2 },
  summaryColumn: { flexBasis: 150, flexGrow: 1, flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 },
  range: { fontSize: 16, color: colors.ink, lineHeight: 44 },
  percentField: { gap: 4, maxWidth: '100%' },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
    width: 100,
    minHeight: 44,
  },
}));
