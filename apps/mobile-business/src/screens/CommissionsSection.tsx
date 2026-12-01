import { useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import type { BusinessApi, Locale, SalonReport, StaffCommissions } from '../api';
import { parsePercent, percentInput, percentText } from '../commissions';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText } from '../ui';
import { SalonReadCache, useScreenLifetime } from './HistoryScreen';
import { readSalonCard } from './SetupCard';
import type { SalonChoice } from './SalonsScreen';

const commissionsCache = new SalonReadCache<StaffCommissions>();

/**
 * Task 375: "Prowizje" in the reports — what each specialist gets of what their paid visits
 * brought, by the percent the salon set (the same as in the cabinet, task 374). Owners and
 * managers also set the percents here; a specialist with own results sees only their own.
 */
export function CommissionsSection(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  report: SalonReport;
  money: (hundredths: number) => string;
  onSaved: () => void;
}) {
  const { api, t, locale, salon, report, money } = props;
  const r = t.reports;
  const canSet = report.scope === 'location' && salon.role !== 'staff';
  const rows = report.staff.filter((s) => s.commissionPercent !== null);
  const [list, setList] = useState<StaffCommissions['staff'] | null>(null);
  const [drafts, setDrafts] = useFormDraft<Record<string, string>>(
    `commissions.${salon.orgId}.${salon.locationId}`,
    {},
  );
  const lifetime = useScreenLifetime(salon);
  const pending = useRef(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');

  const [fieldError, setFieldError] = useState<{ staffId: string; message: string } | null>(null);

  if (!canSet && rows.length === 0) return null;
  const total = rows.reduce((sum, row) => sum + (row.commissionGrosze ?? 0), 0);
  // Task 390: "Do wypłaty" — the commission plus the tips the specialist got in the period.
  const tipsOf = (id: string) => report.tips.staff.find((s) => s.id === id)?.tipsGrosze ?? 0;
  const payout = rows.reduce((sum, row) => sum + (row.commissionGrosze ?? 0) + tipsOf(row.id), 0);

  const clearStaffDraft = (staffId: string) => {
    if (drafts[staffId] === undefined) return;
    setDrafts((current) => {
      // A save can finish after the editor was reopened with another value.
      if (current[staffId] !== drafts[staffId]) return current;
      const remaining = { ...current };
      delete remaining[staffId];
      return remaining;
    });
  };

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

  const save = async ({ staffId, commissionPercent }: StaffCommissions['staff'][number]) => {
    if (pending.current) return;
    const percent = parsePercent(drafts[staffId] ?? percentInput(commissionPercent, locale));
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
      clearStaffDraft(staffId);
      if (signal.aborted) {
        commissionsCache.clear(salon);
        return;
      }
      commissionsCache.set(salon, updated);
      setList(updated.staff);
      setSaved(staffId);
      props.onSaved();
    } catch (e) {
      if (!signal.aborted) setFieldError({ staffId, message: errorText(e, t) });
    } finally {
      pending.current = false;
      if (!signal.aborted) setBusy('');
    }
  };

  return (
    <View style={{ gap: 6 }} testID="report-commissions">
      <Text role="heading" aria-level={2} style={styles.section}>
        {fill(r.commissionsTotal, { amount: rows.length ? money(total) : r.commissionNone })}
      </Text>
      {rows.map((row) => {
        const commission = row.commissionGrosze ?? 0;
        const tips = tipsOf(row.id);
        const detail = fill(r.commissionRow, {
          percent: percentText(row.commissionPercent!, locale),
          amount: money(commission),
        });
        const withTips =
          tips > 0 ? fill(r.payoutRow, { tips: money(tips), total: money(commission + tips) }) : '';
        return (
          <View
            key={row.id}
            accessible
            role="group"
            accessibilityLabel={[row.displayName, detail, withTips].filter(Boolean).join(', ')}
            style={styles.summaryRow}
          >
            <Text aria-hidden style={[styles.name, styles.summaryColumn]}>
              {row.displayName}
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
      {canSet ? (
        <Button
          kind="secondary"
          label={list ? r.commissionsHide : error ? t.day.refresh : r.commissionsSet}
          busy={loading}
          disabled={!!busy}
          expanded={list !== null}
          onPress={() => void open()}
        />
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {canSet && list ? (
        <View style={{ gap: 8 }} testID="commission-list">
          {list.length === 0 ? <Text style={styles.muted}>{t.schedule.noStaff}</Text> : null}
          {list.map((s) => {
            const value = drafts[s.staffId] ?? percentInput(s.commissionPercent, locale);
            const message = fieldError?.staffId === s.staffId ? fieldError.message : '';
            const errorId = `commission-error-${s.staffId}`;
            return (
              <Card key={s.staffId}>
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
                      editable={busy !== s.staffId}
                      value={value}
                      aria-invalid={!!message}
                      accessibilityHint={message || undefined}
                      aria-describedby={message ? errorId : undefined}
                      onChangeText={(text) => {
                        if (message) setFieldError(null);
                        setSaved('');
                        setDrafts((current) => ({ ...current, [s.staffId]: text }));
                      }}
                      maxLength={5}
                      style={[styles.input, !!message && { borderColor: colors.danger }]}
                    />
                    <Text style={styles.muted}>%</Text>
                  </View>
                  <Button
                    label={r.commissionSave}
                    a11yLabel={fill(r.commissionSaveFor, { name: s.displayName })}
                    busy={busy === s.staffId}
                    disabled={!!busy || parsePercent(value) === s.commissionPercent}
                    onPress={() => void save(s)}
                  />
                  {drafts[s.staffId] !== undefined ? (
                    <Button
                      kind="secondary"
                      label={t.team.cancel}
                      a11yLabel={`${t.team.cancel} — ${s.displayName}`}
                      disabled={busy === s.staffId}
                      onPress={() => {
                        if (message) setFieldError(null);
                        clearStaffDraft(s.staffId);
                        setError('');
                      }}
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
                {saved === s.staffId ? (
                  <Text role="status" style={styles.small}>
                    {r.commissionSaved}
                  </Text>
                ) : null}
              </Card>
            );
          })}
          <Text style={styles.small}>{r.commissionsSetHint}</Text>
        </View>
      ) : null}
    </View>
  );
}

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
