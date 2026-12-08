import { memo, useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import type { BusinessApi, Locale, SalonReport, StaffCommissions } from '../api';
import { commissionSummary, parsePercent, percentInput, percentText } from '../commissions';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText } from '../ui';
import { SalonReadCache, useScreenLifetime } from './HistoryScreen';
import { readSalonCard } from './SetupCard';
import type { SalonChoice } from './SalonsScreen';

type StaffEntry = StaffCommissions['staff'][number];
const initialDrafts: Record<string, string> = {};
const commissionsCache = new SalonReadCache<StaffCommissions>();

/**
 * Task 375: "Prowizje" in the reports — what each specialist gets of what their paid visits
 * brought, by the percent the salon set (the same as in the cabinet, task 374). Owners and
 * managers also set the percents here; a specialist with own results sees only their own.
 */
type CommissionProps = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  report: SalonReport;
  showSummary?: boolean;
  money: (hundredths: number) => string;
  onSaved: () => void;
};

export const CommissionsSection = memo(function CommissionsSection(props: CommissionProps) {
  const { t, locale, salon, report, money, showSummary = true } = props;
  const r = t.reports;
  const canSet = report.scope === 'location' && salon.role !== 'staff';
  const { rows, total, payout } = commissionSummary(report.staff, report.tips.staff);
  if (!canSet && (!showSummary || !rows.length)) return null;
  return (
    <View style={{ gap: 6 }} testID="report-commissions">
      {showSummary && (
        <>
          <Text role="heading" aria-level={2} style={styles.section}>
            {fill(r.commissionsTotal, { amount: rows.length ? money(total) : r.commissionNone })}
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
          {rows.length > 0 ? (
            <Text style={styles.name} testID="report-payout">
              {fill(r.payoutTotal, { amount: money(payout) })}
            </Text>
          ) : null}
          {rows.length > 0 ? <Text style={styles.small}>{r.commissionsHint}</Text> : null}
        </>
      )}
      {canSet ? (
        <CommissionEditor
          api={props.api}
          salon={salon}
          t={t}
          locale={locale}
          onSaved={props.onSaved}
        />
      ) : null}
    </View>
  );
});

function CommissionEditor({
  api,
  t,
  locale,
  salon,
  onSaved,
}: Omit<CommissionProps, 'report' | 'money' | 'showSummary'>) {
  const r = t.reports;
  const [list, setList] = useState<StaffCommissions['staff'] | null>(null);
  const [drafts, setDrafts] = useFormDraft(
    `commissions.${salon.orgId}.${salon.locationId}`,
    initialDrafts,
  );
  const lifetime = useScreenLifetime(salon);
  const pending = useRef(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [saved, setSaved] = useState('');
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
        api.commissions(salon.orgId, salon.locationId),
      );
      if (!signal.aborted) setList(next.staff);
    } catch (e) {
      if (!signal.aborted) setError(errorText(e, t));
    } finally {
      pending.current = false;
      if (!signal.aborted) setLoading(false);
    }
  };

  const save = useCallback(
    async ({ staffId, commissionPercent }: StaffEntry, submitted: string | undefined) => {
      if (pending.current || submitted === undefined) return;
      const percent = parsePercent(submitted);
      if (percent === undefined) {
        setFieldError({ staffId, message: r.commissionInvalid });
        return;
      }
      if (percent === commissionPercent) return;
      const signal = lifetime.current!.signal;
      pending.current = true;
      setFieldError(null);
      setBusy(staffId);
      setSaved('');
      setError('');
      try {
        const updated = await api.setCommission(salon.orgId, salon.locationId, staffId, percent);
        clearStaffDraft(staffId, submitted);
        if (signal.aborted) {
          commissionsCache.clear(salon);
          return;
        }
        commissionsCache.set(salon, updated);
        setList(updated.staff);
        setSaved(staffId);
        onSaved();
      } catch (e) {
        if (!signal.aborted) setFieldError({ staffId, message: errorText(e, t) });
      } finally {
        pending.current = false;
        if (!signal.aborted) setBusy('');
      }
    },
    [api, salon, clearStaffDraft, lifetime, onSaved, t, r.commissionInvalid],
  );

  return (
    <>
      <Button
        kind="secondary"
        label={list ? r.commissionsHide : error ? t.day.refresh : r.commissionsSet}
        busy={loading}
        disabled={!!busy}
        expanded={list !== null}
        onPress={() => void open()}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      {list ? (
        <View style={{ gap: 8 }} testID="commission-list">
          {list.length === 0 ? <Text style={styles.muted}>{t.schedule.noStaff}</Text> : null}
          {list.map((person) => (
            <CommissionField
              key={person.staffId}
              person={person}
              draft={drafts[person.staffId]}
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
          ))}
          <Text style={styles.small}>{r.commissionsSetHint}</Text>
        </View>
      ) : null}
    </>
  );
}

const CommissionField = memo(function CommissionField({
  person: s,
  draft,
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
  draft: string | undefined;
  t: Dictionary;
  locale: Locale;
  saving: boolean;
  saved: boolean;
  locked: boolean;
  message: string;
  edit: (staffId: string, text: string) => void;
  save: (person: StaffEntry, draft: string | undefined) => void;
  cancel: (staffId: string, draft: string | undefined) => void;
}) {
  const r = t.reports;
  const value = draft ?? percentInput(s.commissionPercent, locale);
  const errorId = `commission-error-${s.staffId}`;
  return (
    <Card>
      <Text style={styles.name}>
        {s.displayName}
        {s.active ? '' : ` · ${r.commissionInactive}`}
      </Text>
      <View style={styles.row}>
        <View style={styles.percentField}>
          <TextInput
            accessibilityLabel={fill(r.commissionLabel, { name: s.displayName })}
            placeholder={r.commissionNone}
            placeholderTextColor={colors.placeholder}
            keyboardType="decimal-pad"
            editable={!saving}
            value={value}
            aria-invalid={!!message}
            accessibilityHint={message || undefined}
            aria-describedby={message ? errorId : undefined}
            onChangeText={(text) => edit(s.staffId, text)}
            maxLength={5}
            style={[styles.input, !!message && { borderColor: colors.danger }]}
          />
          <Text style={styles.muted}>%</Text>
        </View>
        <Button
          label={r.commissionSave}
          a11yLabel={fill(r.commissionSaveFor, { name: s.displayName })}
          busy={saving}
          disabled={locked || parsePercent(value) === s.commissionPercent}
          onPress={() => void save(s, draft)}
        />
        {draft !== undefined ? (
          <Button
            kind="secondary"
            label={t.team.cancel}
            a11yLabel={`${t.team.cancel} — ${s.displayName}`}
            disabled={saving}
            onPress={() => cancel(s.staffId, draft)}
          />
        ) : null}
      </View>
      {message ? (
        <Text
          role="alert"
          accessibilityLiveRegion="polite"
          nativeID={errorId}
          style={{ color: colors.danger }}
        >
          ! {message}
        </Text>
      ) : null}
      {saved ? (
        <Text role="status" style={styles.small}>
          {r.commissionSaved}
        </Text>
      ) : null}
    </Card>
  );
});

const styles = StyleSheet.create({
  section: { marginTop: 8, fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  summaryRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2 },
  summaryColumn: { flexBasis: 150, flexGrow: 1, flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 },
  percentField: { flexDirection: 'row', alignItems: 'center', gap: 8 },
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
});
