import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type StaffAlertSettings } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { alertSettingsWords } from './staffAlertSettingsWords';

const switches = [
  'morningSummary',
  'unclosedVisits',
  'awaitingApproval',
  'lowStock',
  'syncFailure',
  'monthlySummary',
  'masterStatement',
  'noShowRebookOffer',
] as const;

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
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);

  async function load() {
    setBusy(true);
    setError('');
    try {
      setSettings(await api.getStaffAlertSettings(salon.orgId, salon.locationId));
      setChanges({});
    } catch (err) {
      setError(errorText(err, t) || t.error.network);
    } finally {
      setBusy(false);
    }
  }
  function edit(patch: Partial<StaffAlertSettings>) {
    setChanges((previous) => ({ ...previous, ...patch }));
    setError('');
    setConflict(false);
    setSaved(false);
  }
  async function save() {
    if (!settings) return;
    setBusy(true);
    setError('');
    setSaved(false);
    setConflict(false);
    try {
      setSettings(
        await api.saveStaffAlertSettings(salon.orgId, salon.locationId, {
          ...changes,
          version: settings.version,
        }),
      );
      setChanges({});
      setSaved(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflict(true);
        setSettings(null);
        await load();
      } else setError(errorText(err, t) || t.error.network);
    } finally {
      setBusy(false);
    }
  }
  const form = settings && { ...settings, ...changes };
  function choices(
    label: string,
    values: number[],
    selected: number,
    format: (value: number) => string,
    choose: (value: number) => void,
  ) {
    return (
      <View style={{ gap: 6 }}>
        <Text>{label}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {Array.from(new Set([...values, selected])).map((value) => (
            <Button
              key={value}
              kind="secondary"
              label={format(value)}
              selected={value === selected}
              disabled={busy}
              onPress={() => choose(value)}
            />
          ))}
        </View>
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
              {switches.map((key) => (
                <View key={key} style={{ gap: 4 }}>
                  <Pressable
                    accessibilityRole="switch"
                    aria-checked={form[key]}
                    accessibilityState={{ checked: form[key], disabled: busy }}
                    accessibilityLabel={words[key]}
                    disabled={busy}
                    onPress={() => edit({ [key]: !form[key] })}
                    style={{
                      minHeight: 44,
                      minWidth: 44,
                      flexDirection: 'row',
                      gap: 8,
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ flex: 1 }}>{words[key]}</Text>
                    <View style={[styles.track, form[key] && styles.enabled]}>
                      <View style={styles.thumb} />
                    </View>
                  </Pressable>
                  {key === 'awaitingApproval' &&
                    form.awaitingApproval &&
                    choices(
                      words.after,
                      [1, 2, 3, 4, 6, 8, 12, 24],
                      form.awaitingApprovalHours,
                      (v) => words.hours.replace('{n}', String(v)),
                      (v) => edit({ awaitingApprovalHours: v }),
                    )}
                  {key === 'noShowRebookOffer' && <Text>{words.noShowRebookOfferHint}</Text>}
                </View>
              ))}
              {choices(
                words.tillDifference,
                [5, 10, 20, 50, 100],
                form.tillDifferenceGrosze / 100,
                (v) => words.tillDifferenceValue.replace('{amount}', String(v)),
                (v) => edit({ tillDifferenceGrosze: Math.round(v * 100) }),
              )}
              <Button label={words.save} busy={busy} onPress={save} />
            </>
          )}
          {error && <ErrorText>{error}</ErrorText>}
          {!form && (busy ? <Text>{t.loading}</Text> : <Button label={t.retry} onPress={load} />)}
          {saved && (
            <Text accessibilityLiveRegion="polite" role="status">
              {words.saved}
            </Text>
          )}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 40,
    height: 24,
    borderRadius: 12,
    padding: 3,
    backgroundColor: colors.muted,
    alignItems: 'flex-start',
  },
  enabled: { alignItems: 'flex-end', backgroundColor: colors.accent },
  thumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.card },
});
