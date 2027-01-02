import { staffLinkWords } from '../locales/staffLinkWords';
import { readRates, type TeamRatesData } from '../rateStepsApi';
import { staffLanguageCodes } from '../staffLanguageCodes';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { ActionError } from './BookingLinkScreen';
import { RateProgress } from './RateSteps';
import { Portfolio } from './ProfilePhotos';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type StaffList } from '../api';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import type { Dictionary } from '../i18n';
import {
  languagesChanged,
  saveLanguages,
  SPOKEN,
  selectedLanguages,
  toggleLanguageEdit,
  type LanguageEdits,
} from '../profile';
import { Button, Card, colors, Heading } from '../ui';
import { SalonReadCache } from './HistoryScreen';
import { salonChoiceName } from './salonChoiceDetails';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { LanguageChecklist } from './LanguageChecklist';
import { SaveBar, useBackButton, useLeaveCheck } from './SaveBar';
import { themedStyles } from '../theme';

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
  onGoal?: () => void;
  onBack: () => void;
};
async function readProfile(api: BusinessApi, salon: SalonChoice, staffId: string) {
  const staff = await api.staff(salon.orgId, salon.locationId);
  const mine = staff.find((member) => member?.id === staffId);
  if (!mine) throw new ApiError(404, 'Profile not found');
  return checkedProfile(mine, staffId);
}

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
      .read(salon, () => readProfile(api, salon, staffId), cacheKey, signal)
      .then((mine) => {
        if (signal.aborted) return;
        setLoadError(null);
        setMe(mine);
      })
      .catch((cause: unknown) => !signal.aborted && setLoadError({ cause }));
    return () => controller.abort();
  }, [api, salon, staffId, loadAttempt, cacheKey]);

  async function save(): Promise<boolean> {
    if (saving.current) return false;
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
          // After a failed try the owner may have changed the same list: add to what is there now.
          const wanted = saveFailure
            ? selectedLanguages((await readProfile(api, salon, staffId)).languages, edits)
            : chosen;
          const updated = checkedProfile(
            await saveLanguages(api, salon.orgId, salon.locationId, staffId, wanted),
            staffId,
          );
          if (languagesChanged(updated.languages, wanted)) {
            throw new ApiError(502, 'Unconfirmed language selection');
          }
          return updated;
        },
        cacheKey,
      );
      setMe(updatedProfile);
      clearSubmittedEdits();
      setSaved(true);
      return true;
    } catch (e) {
      setSaveFailure({ cause: e });
      if (errorText(e, t)) setExpanded(true);
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const check = useLeaveCheck({
    t,
    dirty,
    what: t.settings.changed.languages,
    busy,
    save,
    discard: () => {
      setEdits({});
      setSaveFailure(null);
    },
  });
  // A save on its way finishes by itself, so the specialist may leave meanwhile.
  const back = () => (busy ? onBack() : check.leave(onBack));
  useBackButton(back);

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.screen}>
        <View style={styles.row}>
          <Button kind="link" label={p.back} onPress={back} />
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
              {props.onGoal && (
                <Button
                  kind="link"
                  label={staffLinkWords[props.locale].goal}
                  disabled={busy}
                  onPress={props.onGoal}
                />
              )}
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
                  <LanguageChecklist
                    t={t}
                    locale={props.locale}
                    saved={me.languages ?? []}
                    chosen={chosen}
                    disabled={busy}
                    error={saveError || undefined}
                    describedBy={languageDescription}
                    onToggle={(code) => {
                      if (saving.current) return;
                      setSaved(false);
                      setSaveFailure(null);
                      setEdits((current) => toggleLanguageEdit(me.languages, current, code));
                    }}
                  />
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
            {saved && !dirty ? (
              <Text role="status" accessibilityLiveRegion="polite" style={styles.info}>
                {p.saved}
              </Text>
            ) : null}
          </>
        ) : !loadError ? (
          <Text style={styles.muted}>{t.loading}</Text>
        ) : null}
      </ScrollView>
      {dirty ? <SaveBar label={p.save} busy={busy} onSave={save} /> : null}
      {check.sheet}
    </View>
  );
}

const styles = themedStyles(() => ({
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
  summary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  summaryText: { textAlign: 'left', color: colors.muted, fontSize: 14 },
}));
