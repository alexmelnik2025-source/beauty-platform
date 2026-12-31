import { readRates, type TeamRatesData } from '../rateStepsApi';
import { staffLanguageCodes } from '../staffLanguageCodes';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { ActionError } from './BookingLinkScreen';
import { RateProgress } from './RateSteps';
import { Portfolio } from './ProfilePhotos';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type StaffList } from '../api';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import type { Dictionary } from '../i18n';
import {
  languagesChanged,
  saveLanguages,
  selectedLanguages,
  SPOKEN,
  toggleLanguageEdit,
  type LanguageEdits,
} from '../profile';
import { Button, Card, colors, Heading, Pressable } from '../ui';
import { SalonReadCache } from './HistoryScreen';
import { salonChoiceName } from './salonChoiceDetails';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';

const profiles = new SalonReadCache<StaffList[number]>();
const noEdits: LanguageEdits = {};

function checkedProfile(member: StaffList[number], staffId: string) {
  if (
    member?.id !== staffId ||
    typeof member.displayName !== 'string' ||
    !member.displayName.trim() ||
    !Array.isArray(member.languages) ||
    !member.languages.every((code) => SPOKEN.some((language) => language.code === code))
  ) {
    throw new ApiError(502, 'Invalid staff profile');
  }
  return member;
}

/**
 * Task 96: "Mój profil" — the signed-in specialist's own profile in this salon: the languages
 * they speak with clients (task 81: the "Mówi po" filter and the flags next to their name).
 * The server lets a specialist change only their own profile.
 */
type ProfileProps = {
  locale: Locale;
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  staffId: string;
  canViewEarnings?: boolean;
  onBack: () => void;
};
export function ProfileScreen(props: ProfileProps) {
  return (
    <StaffProfile
      key={JSON.stringify([
        props.salon.orgId,
        props.salon.locationId,
        salonSelectionKey(props.salon),
        props.staffId,
      ])}
      {...props}
    />
  );
}

function StaffProfile(props: ProfileProps) {
  const { api, t, salon, staffId, onBack } = props;
  const p = t.profile;
  const cacheKey = JSON.stringify([salonSelectionKey(salon), staffId]);
  const [rate, setRate] = useState<TeamRatesData['staff'][number]>();
  useEffect(() => {
    if (!props.canViewEarnings || salon.role !== 'staff') return;
    let active = true;
    readRates(api, salon)
      .then((data) => {
        if (active) setRate(data.staff.find((s) => s.staffId === staffId));
      })
      .catch(() => {
        if (active) setRate(undefined);
      });
    return () => {
      active = false;
    };
  }, [api, salon, staffId, props.canViewEarnings]);
  const [me, setMe] = useState<StaffList[number] | null>(null);
  const [edits, setEdits, clearSubmittedEdits] = useFormDraft<LanguageEdits>(
    `profile.${salon.orgId}.${salon.locationId}.${staffId}.languages`,
    noEdits,
  );
  const chosen = selectedLanguages(me?.languages ?? [], edits);
  const [expanded, setExpanded] = useState(false);
  const summary = staffLanguageCodes(chosen, props.locale);
  const dirty = !!me && languagesChanged(me.languages, chosen);
  const [loadError, setLoadError] = useState<{ cause: unknown } | null>(null);
  const [saveFailure, setSaveFailure] = useState<{ cause: unknown } | null>(null);
  const saveError = saveFailure && errorText(saveFailure.cause, t);
  const languageDescription = saveError ? 'profile-languages-error' : 'profile-languages-hint';
  const [saved, setSaved] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    profiles
      .read(
        salon,
        async () => {
          const staff = await api.staff(salon.orgId, salon.locationId);
          const mine = staff.find((member) => member?.id === staffId);
          if (!mine) throw new ApiError(404, 'Profile not found');
          return checkedProfile(mine, staffId);
        },
        cacheKey,
        signal,
      )
      .then((mine) => {
        if (signal.aborted) return;
        setLoadError(null);
        setMe(mine);
      })
      .catch((cause: unknown) => !signal.aborted && setLoadError({ cause }));
    return () => controller.abort();
  }, [api, salon, staffId, loadAttempt, cacheKey]);

  // Android "back" goes to the day.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  async function save() {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setSaveFailure(null);
    setSaved(false);
    try {
      // A profile reopened during the write waits for the server's saved version.
      profiles.clear(salon);
      const updatedProfile = await profiles.read(
        salon,
        async () => {
          const updated = checkedProfile(
            await saveLanguages(api, salon.orgId, salon.locationId, staffId, chosen),
            staffId,
          );
          if (languagesChanged(updated.languages, chosen)) {
            throw new ApiError(502, 'Unconfirmed language selection');
          }
          return updated;
        },
        cacheKey,
      );
      setMe(updatedProfile);
      clearSubmittedEdits();
      setSaved(true);
    } catch (e) {
      setSaveFailure({ cause: e });
      if (errorText(e, t)) setExpanded(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.row}>
        <Button kind="link" label={p.back} onPress={onBack} />
      </View>
      <Heading>{p.title}</Heading>
      {me && <Portfolio api={api} salon={salon} t={t} staffId={staffId} editable />}
      {loadError ? (
        <>
          <ActionError message={errorText(loadError.cause, t) || t.error.network} t={t} />
          <Button
            label={t.retry}
            onPress={() => {
              setLoadError(null);
              setLoadAttempt((attempt) => attempt + 1);
            }}
          />
        </>
      ) : null}
      {me ? (
        <>
          <Card>
            <Text style={styles.name}>{me.displayName}</Text>
            {summary && (
              <Text accessibilityLabel={summary.label} style={styles.summaryText}>
                {summary.text}
              </Text>
            )}
            <Text style={styles.muted}>{salonChoiceName(salon)}</Text>
          </Card>
          {props.canViewEarnings && rate && (
            <RateProgress person={rate} locale={props.locale} currency={salon.currency} />
          )}
          <Text nativeID="profile-languages-label" style={styles.section}>
            {p.languages}
          </Text>
          <View style={styles.summary}>
            <Button
              kind="link"
              compact
              label={t.newVisit.change}
              expanded={expanded}
              disabled={busy}
              onPress={() => setExpanded(!expanded)}
            />
          </View>
          {expanded && (
            <>
              <Text nativeID="profile-languages-hint" style={styles.muted}>
                {p.languagesHint}
              </Text>
              <View
                role="group"
                accessibilityLabel={p.languages}
                aria-labelledby="profile-languages-label"
                aria-invalid={!!saveError}
                aria-describedby={languageDescription}
                style={[styles.choices, !!saveError && styles.invalid]}
              >
                {SPOKEN.map((l) => {
                  const on = chosen.includes(l.code);
                  return (
                    <Pressable
                      key={l.code}
                      accessibilityRole="checkbox"
                      accessibilityLabel={l.name}
                      accessibilityHint={saveError || undefined}
                      disabled={busy}
                      accessibilityState={{ checked: on, disabled: busy }}
                      aria-checked={on}
                      aria-invalid={!!saveError}
                      aria-describedby={languageDescription}
                      onPress={() => {
                        if (saving.current) return;
                        setSaved(false);
                        setSaveFailure(null);
                        setEdits((current) => toggleLanguageEdit(me.languages, current, l.code));
                      }}
                      style={[styles.option, on && styles.optionOn]}
                    >
                      <Text style={styles.optionText}>{l.name}</Text>
                      <Text style={styles.tick}>{on ? '✓' : ''}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}
          {saveFailure && !saveError ? (
            <ActionError message={t.error.network} t={t} keepNotice />
          ) : saveError ? (
            <Text
              nativeID="profile-languages-error"
              role="alert"
              accessibilityLiveRegion="assertive"
              style={styles.fieldError}
            >
              ! {saveError}
            </Text>
          ) : null}
          {dirty || saved ? (
            <Text
              role="status"
              accessibilityLiveRegion="polite"
              style={dirty ? styles.muted : styles.info}
            >
              {dirty ? t.navigation.unsaved : p.saved}
            </Text>
          ) : null}
          {(expanded || dirty) && (
            <Button label={p.save} busy={busy} disabled={!dirty} onPress={() => void save()} />
          )}
        </>
      ) : !loadError ? (
        <Text style={styles.muted}>{t.loading}</Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 10 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  name: { fontSize: 18, fontWeight: '700', color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  section: {
    marginTop: 10,
    fontSize: 13,
    fontWeight: '700',
    color: colors.muted,
    letterSpacing: 1,
  },
  info: { color: colors.success, fontSize: 15 },
  choices: { gap: 8 },
  invalid: { borderColor: colors.danger, borderWidth: 1, borderRadius: 12, padding: 4 },
  fieldError: { color: colors.danger, fontSize: 15 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 16,
  },
  optionOn: { borderColor: colors.accent, borderWidth: 2 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  summaryText: { textAlign: 'left', color: colors.muted, fontSize: 14 },
  optionText: { fontSize: 16, fontWeight: '600', color: colors.ink, flex: 1 },
  tick: { fontSize: 18, fontWeight: '700', color: colors.ink, minWidth: 20, textAlign: 'center' },
});
