import { useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type StaffAlertSettings } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { currencySign } from '../money';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { businessSetupWords } from './businessSetupWords';
import { alertSettingsWords } from './staffAlertSettingsWords';
import { themedStyles } from '../theme';

const switches = [
  'morningSummary',
  'unclosedVisits',
  'awaitingApproval',
  'lowStock',
  'shopOrders',
  'newReviews',
  'syncFailure',
  'monthlySummary',
  'masterStatement',
  'noShowRebookOffer',
] as const;

function validSettings(value: StaffAlertSettings, previous: StaffAlertSettings | null) {
  return (
    value != null &&
    switches.some((key) => typeof value[key] === 'boolean') &&
    switches.every(
      (key) =>
        typeof value[key] === 'boolean' ||
        (value[key] === undefined && previous?.[key] === undefined),
    ) &&
    Number.isSafeInteger(value.version) &&
    value.version >= 0 &&
    Number.isSafeInteger(value.awaitingApprovalHours) &&
    value.awaitingApprovalHours >= 1 &&
    value.awaitingApprovalHours <= 48 &&
    Number.isSafeInteger(value.tillDifferenceGrosze) &&
    value.tillDifferenceGrosze >= 0 &&
    value.tillDifferenceGrosze <= 1_000_000
  );
}

function pendingChanges(
  settings: StaffAlertSettings,
  draft: Partial<StaffAlertSettings>,
  edited = draft,
  invalid: string[] = [],
) {
  const next = { ...draft };
  for (const key of Object.keys(edited) as (keyof StaffAlertSettings)[]) {
    // Corrections to rejected fields must be sent back for validation.
    if (!invalid.includes(key) && next[key] === settings[key]) delete next[key];
  }
  return next;
}

export function StaffAlertSettingsSection({
  api,
  salon,
  t,
  locale,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
}) {
  const words = alertSettingsWords[locale];
  const [expanded, setExpanded] = useState(false);
  const [settings, setSettings] = useState<StaffAlertSettings | null>(null);
  const [changes, setChanges] = useState<Partial<StaffAlertSettings>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<string[]>([]);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);

  const inFlight = useRef(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  async function load() {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await refresh();
    } finally {
      inFlight.current = false;
    }
  }
  async function refresh() {
    setBusy(true);
    setError('');
    try {
      const current = await api.getStaffAlertSettings(salon.orgId, salon.locationId);
      if (!validSettings(current, settings)) throw new Error('Invalid staff alert settings');
      setSettings(current);
      setNeedsRefresh(false);
      if (settings) {
        const pending = pendingChanges(current, changes);
        setChanges(pending);
        const matches = Object.keys(pending).length === 0;
        setConflict(!matches);
        if (matches) {
          setSaved(true);
        }
      }
    } catch (err) {
      setNeedsRefresh(true);
      setError(errorText(err, t) || t.error.network);
    } finally {
      setBusy(false);
    }
  }
  function edit(
    ...[key, value]:
      [(typeof switches)[number]] | ['awaitingApprovalHours' | 'tillDifferenceGrosze', number]
  ) {
    setInvalid((fields) =>
      fields.filter(
        (field) =>
          field !== key && !(field === 'awaitingApprovalHours' && key === 'awaitingApproval'),
      ),
    );
    setChanges((previous) => {
      // Two taps may share a render. Toggle the latest draft, including queued edits.
      const update = { [key]: value ?? !(previous[key] ?? settings?.[key]) };
      const next = { ...previous, ...update };
      if (
        key === 'awaitingApproval' &&
        update[key] === false &&
        invalid.includes('awaitingApprovalHours')
      ) {
        delete next.awaitingApprovalHours;
      }
      return settings ? pendingChanges(settings, next, update, invalid) : next;
    });
    setError('');
    setConflict(false);
    setSaved(false);
  }
  async function save() {
    if (!settings || busy || saved || inFlight.current || needsRefresh) return;
    inFlight.current = true;
    setInvalid([]);
    setBusy(true);
    setError('');
    setSaved(false);
    setConflict(false);
    try {
      const current = await api.saveStaffAlertSettings(salon.orgId, salon.locationId, {
        ...changes,
        version: settings.version,
      });
      if (
        !validSettings(current, settings) ||
        Object.keys(pendingChanges(current, changes)).length > 0
      ) {
        // The write may have succeeded. Reconcile the draft before sending it again.
        setNeedsRefresh(true);
        setError(t.error.network);
        return;
      }
      setSettings(current);
      setChanges({});
      setSaved(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await refresh();
      } else {
        const fields =
          err instanceof ApiError && err.code === 'VALIDATION_ERROR'
            ? err.details
                .map(({ path }) => path)
                .filter(
                  (path) =>
                    availableSwitches.some((key) => key === path) ||
                    path === 'tillDifferenceGrosze' ||
                    (path === 'awaitingApprovalHours' &&
                      (changes.awaitingApproval ?? settings.awaitingApproval)),
                )
            : [];
        if (fields.length) setInvalid(fields);
        else setError(errorText(err, t) || t.error.network);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const form = settings && { ...settings, ...changes };
  const availableSwitches = switches.filter((key) => form?.[key] !== undefined);
  function fieldError(key: string) {
    return invalid.includes(key) ? (
      <ErrorText
        nativeID={`alert-error-${key}`}
      >{`! ${businessSetupWords[locale].invalid}`}</ErrorText>
    ) : null;
  }
  function choices(
    key: 'awaitingApprovalHours' | 'tillDifferenceGrosze',
    label: string,
    values: number[],
    selected: number,
    format: (value: number) => string,
    choose: (value: number) => void,
  ) {
    return (
      <View
        role="group"
        accessibilityLabel={label}
        accessible={false}
        aria-invalid={invalid.includes(key)}
        aria-describedby={invalid.includes(key) ? `alert-error-${key}` : undefined}
        style={[{ gap: 6 }, invalid.includes(key) && styles.invalid]}
      >
        <Text style={{ color: colors.text }}>{label}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {Array.from(new Set([...values, selected])).map((value) => (
            <Button
              key={value}
              kind="secondary"
              label={format(value)}
              a11yLabel={Platform.OS === 'web' ? undefined : `${label}: ${format(value)}`}
              selected={value === selected}
              disabled={busy}
              onPress={() => choose(value)}
            />
          ))}
        </View>
        {fieldError(key)}
      </View>
    );
  }
  return (
    <Card>
      <Button
        kind="secondary"
        label={words.title}
        expanded={expanded}
        onPress={async () => {
          setExpanded(!expanded);
          if (!expanded && !settings && !busy) await load();
        }}
      />
      {expanded && (
        <View style={{ gap: 12 }}>
          {conflict && <ErrorText>{words.conflict}</ErrorText>}
          {form && (
            <>
              {availableSwitches.map((key) => (
                <View key={key} style={{ gap: 4 }}>
                  <Pressable
                    accessibilityRole="switch"
                    aria-invalid={invalid.includes(key)}
                    aria-describedby={
                      invalid.includes(key)
                        ? `alert-error-${key}`
                        : key === 'noShowRebookOffer'
                          ? 'rebook-offer-hint'
                          : undefined
                    }
                    aria-checked={form[key]}
                    accessibilityState={{ checked: form[key], disabled: busy }}
                    accessibilityLabel={words[key]}
                    accessibilityHint={
                      invalid.includes(key)
                        ? businessSetupWords[locale].invalid
                        : key === 'noShowRebookOffer'
                          ? words.noShowRebookOfferHint
                          : undefined
                    }
                    disabled={busy}
                    onPress={() => edit(key)}
                    style={[
                      {
                        minHeight: 44,
                        minWidth: 44,
                        flexDirection: 'row',
                        gap: 8,
                        alignItems: 'center',
                      },
                      invalid.includes(key) && styles.invalid,
                    ]}
                  >
                    <Text style={{ color: colors.text, flex: 1, minWidth: 0 }}>{words[key]}</Text>
                    <View style={[styles.track, form[key] && styles.enabled]}>
                      <View style={styles.thumb} />
                    </View>
                  </Pressable>
                  {fieldError(key)}
                  {key === 'awaitingApproval' &&
                    form.awaitingApproval &&
                    choices(
                      'awaitingApprovalHours',
                      words.after,
                      [1, 2, 3, 4, 6, 8, 12, 24, settings.awaitingApprovalHours],
                      form.awaitingApprovalHours,
                      (v) => words.hours.replace('{n}', String(v)),
                      (v) => edit('awaitingApprovalHours', v),
                    )}
                  {key === 'noShowRebookOffer' && (
                    <Text style={{ color: colors.text }} nativeID="rebook-offer-hint">
                      {words.noShowRebookOfferHint}
                    </Text>
                  )}
                </View>
              ))}
              {choices(
                'tillDifferenceGrosze',
                words.tillDifference,
                [5, 10, 20, 50, 100, settings.tillDifferenceGrosze / 100],
                form.tillDifferenceGrosze / 100,
                (v) => v + ' ' + currencySign(salon.currency),
                (v) => edit('tillDifferenceGrosze', Math.round(v * 100)),
              )}
              <Button
                label={needsRefresh ? t.day.refresh : error ? t.retry : words.save}
                disabled={saved}
                busy={busy}
                onPress={needsRefresh ? load : save}
              />
            </>
          )}
          {error ? <ErrorText>{error}</ErrorText> : null}
          {!form &&
            (busy ? (
              <Text style={{ color: colors.text }}>{t.loading}</Text>
            ) : (
              <Button label={t.retry} onPress={load} />
            ))}
          {saved && (
            <Text style={{ color: colors.text }} accessibilityLiveRegion="polite" role="status">
              {words.saved}
            </Text>
          )}
        </View>
      )}
    </Card>
  );
}

const styles = themedStyles(() => ({
  invalid: { borderWidth: 1, borderColor: colors.danger, borderRadius: 12, padding: 4 },
  track: {
    flexShrink: 0,
    width: 40,
    height: 24,
    borderRadius: 12,
    padding: 3,
    backgroundColor: colors.muted,
    alignItems: 'flex-start',
  },
  enabled: { alignItems: 'flex-end', backgroundColor: colors.accent },
  thumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.card },
}));
