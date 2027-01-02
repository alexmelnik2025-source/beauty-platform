import { Portfolio } from './ProfilePhotos';
import { checkedPhotoType } from '../salonPhotos';
import { FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useRef, useState } from 'react';
import { Image, Switch, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type StaffList } from '../api';
import { useTeamRead, uncertainWrite } from '../team';
import { sameSelection } from '../profile';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import {
  appliedProfileChange,
  profileChanges,
  profileForm,
  serviceChoices,
  SPECIALTIES,
  type Specialty,
  type StaffProfileForm,
} from '../staffProfile';
import { uploadErrorText } from '../salonPhotos';
import { Button, Card, colors, ErrorText, Pressable, switchTouchTarget } from '../ui';
import { useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type ProfileFields = Omit<StaffProfileForm, 'specialties' | 'serviceIds'>;
type ChoiceEdit<T> = { id: T; selected: boolean };
type ProfileDraft = Partial<ProfileFields> & {
  specialties?: ChoiceEdit<Specialty>[];
  serviceIds?: ChoiceEdit<string>[];
};

/** Untouched choices follow the server. Newly selected specialties come last (the first is primary). */
function editedChoices<T>(saved: T[], edits: ChoiceEdit<T>[] = []): T[] {
  return [
    ...saved.filter((id) => !edits.some((edit) => edit.id === id)),
    ...edits.filter((edit) => edit.selected).map((edit) => edit.id),
  ];
}

function editChoice<T>(
  saved: T[],
  edits: ChoiceEdit<T>[] = [],
  id: T,
  selected: boolean,
  ordered = false,
): ChoiceEdit<T>[] {
  const other = edits.filter((edit) => edit.id !== id);
  if (selected === saved.includes(id)) {
    // Re-selecting a specialty moves it to the end, which can change the primary specialty.
    if (!ordered || !selected || editedChoices(saved, other).at(-1) === id) return other;
  }
  return [...other, { id, selected }];
}

// A roster summary is not an editable profile. Check write responses before replacing the draft.
function checkedProfile(person: StaffList[number], staffId: string) {
  if (
    !person ||
    person.id !== staffId ||
    typeof person.displayName !== 'string' ||
    !person.displayName.trim() ||
    typeof person.active !== 'boolean' ||
    (person.bio != null && typeof person.bio !== 'string') ||
    (person.customSpecialty != null && typeof person.customSpecialty !== 'string') ||
    !Array.isArray(person.specialties) ||
    !person.specialties.every((code) => SPECIALTIES.includes(code)) ||
    !Array.isArray(person.serviceIds) ||
    !person.serviceIds.every((id) => typeof id === 'string' && id.trim())
  ) {
    throw new ApiError(502, 'Incomplete staff profile');
  }
  return person;
}

/**
 * Task 326: the top of a specialist's page in "Grafik zespołu" (owner or manager) — the name
 * clients see, a description, the specialties and "Przyjmuje klientów"; task 327: which services
 * they perform. Like the specialist's card in the cabinet's "Zespół". The server checks the rights
 * and the version (someone else may have saved the profile meanwhile). Task 339: the photo
 * clients see — from the phone's gallery (square), or removed.
 */
export function StaffProfileSection(props: {
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  staffId: string;
  ownProfile?: boolean;
  /** The name changed: the page title and the team list show the new one. */
  onRenamed: (name: string) => void;
  /** Task 372: after the server saved the profile or the photo — the team list reloads. */
  onSaved?: () => void;
}) {
  const { api, t, salon, staffId, onRenamed } = props;
  const p = t.staffProfile;
  const lifetime = useScreenLifetime(salon, staffId);
  const profile = useTeamRead(
    useCallback(async () => {
      const list = await withNetworkTimeout(
        api.staff(salon.orgId, salon.locationId),
        lifetime.current?.signal,
      );
      const person = list.find((entry) => entry?.id === staffId);
      return person ? checkedProfile(person, staffId) : null;
    }, [api, salon, staffId, lifetime]),
    t,
  );
  const catalog = useTeamRead(
    useCallback(async () => {
      const list = await withNetworkTimeout(
        api.services(salon.orgId, salon.locationId),
        lifetime.current?.signal,
      );
      if (
        !Array.isArray(list) ||
        !list.every(
          (service) =>
            typeof service?.id === 'string' &&
            service.id.trim() &&
            typeof service.name === 'string' &&
            service.name.trim() &&
            typeof service.active === 'boolean',
        )
      )
        throw new ApiError(502, 'Incomplete service catalog');
      return list;
    }, [api, salon, lifetime]),
    t,
  );
  const { data: staff, setData: setStaff } = profile;
  const services = catalog.data;
  const readError = profile.error || catalog.error;
  const loading = profile.loading;
  const [draft, setDraft] = useFormDraft<ProfileDraft | null>(`staffProfile.${staffId}`, null);
  const savedForm = staff && profileForm(staff);
  const form = savedForm &&
    draft && {
      ...savedForm,
      ...draft,
      specialties: editedChoices(savedForm.specialties, draft.specialties),
      serviceIds: editedChoices(savedForm.serviceIds, draft.serviceIds),
    };
  const [error, setError] = useState('');
  const [rejectedFields, setRejectedFields] = useState<string[]>([]);
  const [nameInvalid, setNameInvalid] = useState(false);
  const [bioInvalid, setBioInvalid] = useState(false);
  const nameError = form && form.displayName.trim().length > 80 ? `${p.name} (≤ 80)` : p.noName;
  const submitting = useRef(false);
  const verifyProfile = useRef(false);
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  /** Task 339: "Usunąć zdjęcie?" is open. */
  const [removingPhoto, setRemovingPhoto] = useState(false);

  function editField<K extends keyof ProfileFields>(key: K, value: ProfileFields[K]) {
    setRejectedFields((fields) => fields.filter((field) => field !== key));
    setDraft((current) => {
      if (!current || !savedForm) return current;
      const next = { ...current, [key]: value };
      if (value === savedForm[key]) delete next[key];
      return next;
    });
  }

  async function run(action: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function save() {
    const signal = lifetime.current?.signal;
    if (!staff || !form || signal?.aborted) return;
    setError('');
    setInfo('');
    setRejectedFields([]);
    const checked = profileChanges(staff, form);
    const invalidName = 'problem' in checked || form.displayName.trim().length > 80;
    const invalidBio = form.bio.trim().length > 500;
    setNameInvalid(invalidName);
    setBioInvalid(invalidBio);
    if (invalidName || invalidBio) {
      return;
    }
    if (!checked.change && !checked.serviceIds) {
      setInfo(p.nothing);
      setDraft(null);
      return;
    }
    if (checked.serviceIds && !services) return;
    let saved = staff;
    try {
      if (checked.change) {
        // A successful GET dismisses the offline banner, so verify a lost PATCH
        // on the next save. A changed version needs review unless our fields match.
        if (verifyProfile.current || !Number.isSafeInteger(staff.version)) {
          const fresh = await profile.reload();
          if (!fresh || signal?.aborted) return;
          if (!Number.isSafeInteger(fresh.version)) {
            setError(t.error.generic);
            return;
          }
          verifyProfile.current = false;
          if (appliedProfileChange(fresh, checked.change)) saved = fresh;
          else if (fresh.version !== staff.version) {
            if (fresh.displayName !== staff.displayName) onRenamed(fresh.displayName);
            setError(p.changedMeanwhile);
            return;
          }
        }
        if (saved === staff) {
          try {
            const updated = await api.updateStaff(
              salon.orgId,
              salon.locationId,
              staffId,
              staff.version,
              checked.change,
            );
            if (signal?.aborted) return;
            saved = checkedProfile(updated, staffId);
          } catch (e) {
            if (signal?.aborted) return;
            if (!(e instanceof ApiError && e.code === 'VERSION_CONFLICT')) {
              verifyProfile.current = uncertainWrite(e);
              throw e;
            }
            const fresh = await profile.reload();
            if (!fresh || signal?.aborted) return;
            if (!appliedProfileChange(fresh, checked.change)) {
              if (fresh.displayName !== staff.displayName) onRenamed(fresh.displayName);
              setError(p.changedMeanwhile);
              return;
            }
            saved = fresh;
          }
        }
      }
      if (checked.serviceIds) {
        // PUT replaces all assignments without checking a version. A successful PATCH
        // already returned the latest list. For service-only saves (including retries),
        // read it first and apply only the choices touched on this phone.
        let baseline = saved;
        if (!checked.change) {
          const fresh = await profile.reload();
          if (!fresh || signal?.aborted) return;
          baseline = fresh;
        }
        if (baseline.active !== form.active) {
          setError(p.changedMeanwhile);
          return;
        }
        const ids = editedChoices(baseline.serviceIds, draft?.serviceIds);
        if (sameSelection(ids, baseline.serviceIds)) {
          saved = baseline;
        } else {
          const updated = await api.setStaffServices(salon.orgId, salon.locationId, staffId, ids);
          if (signal?.aborted) return;
          saved = checkedProfile(updated, staffId);
        }
      }
      setStaff(saved);
      setDraft((current) => (current === draft ? null : current));
      setInfo(p.saved);
    } catch (e) {
      if (signal?.aborted) return;
      // The profile PATCH can succeed even if updating its services fails. Retry only the services.
      if (saved !== staff) {
        setStaff(saved);
        setDraft((current) =>
          current && current === draft ? { serviceIds: current.serviceIds } : current,
        );
      }
      const fields = e instanceof ApiError ? e.details.map(({ path }) => path) : [];
      setRejectedFields(fields);
      if (
        !fields.length ||
        fields.some((field) => !['displayName', 'bio', 'customSpecialty'].includes(field))
      )
        setError(errorText(e, t) || t.error.network);
    } finally {
      if (!signal?.aborted && saved !== staff) {
        if (saved.displayName !== staff.displayName) onRenamed(saved.displayName);
        props.onSaved?.();
      }
    }
  }

  /** Task 339: a square photo from the gallery replaces the old one. */
  async function pickPhoto() {
    setRemovingPhoto(false);
    setError('');
    setInfo('');
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    try {
      const result = await uploadPickedStaffPhoto(signal, (blob, type) =>
        api.setStaffPhoto(salon.orgId, salon.locationId, staffId, blob, type),
      );
      if (signal.aborted || result === 'canceled') return;
      if (result !== 'saved') return setError(t.salon[result]);
      await profile.reload();
      if (signal.aborted) return;
      setInfo(p.photoSaved);
      props.onSaved?.();
    } catch (e) {
      if (signal.aborted) return;
      setError(uploadErrorText(e, t) ?? (errorText(e, t) || t.error.network));
    }
  }

  async function removePhoto() {
    setRemovingPhoto(false);
    setError('');
    setInfo('');
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    let failure: string | undefined;
    try {
      await api.removeStaffPhoto(salon.orgId, salon.locationId, staffId);
    } catch (e) {
      failure = errorText(e, t) || t.error.network;
    }
    if (signal.aborted) return;
    const fresh = await profile.reload();
    if (signal.aborted) return;
    if (failure && (!fresh || fresh.photoUrl)) return setError(failure);
    setInfo(p.photoRemoved);
    props.onSaved?.();
  }

  const retry = (
    <Button
      kind="secondary"
      label={readError ? t.retry : t.day.refresh}
      a11yLabel={`${readError ? t.retry : t.day.refresh}: ${p.title}`}
      busy={busy}
      onPress={() => {
        if (profile.error || !staff || error === t.error.network) {
          setError('');
          void profile.reload();
        }
        if (catalog.error) void catalog.reload();
      }}
    />
  );
  const readFeedback = readError ? (
    <>
      <ErrorText>{readError}</ErrorText>
      {retry}
    </>
  ) : null;
  if (!staff)
    return (
      <View style={{ gap: 8 }}>
        <Text role="heading" aria-level={2} style={styles.section}>
          {p.title}
        </Text>
        {readFeedback ?? (
          <Text role="status" style={styles.muted}>
            {loading ? t.loading : t.salon.choiceNone}
          </Text>
        )}
        {!loading && !readError ? retry : null}
      </View>
    );

  const offered = services?.filter((s) => s.active);
  const assignedCount = offered?.filter((s) => staff.serviceIds.includes(s.id)).length;
  const specialtyText = [
    ...staff.specialties.map((c) => p.names[c]),
    ...(staff.customSpecialty ? [staff.customSpecialty] : []),
  ].join(', ');

  return (
    <>
      <Text role="heading" aria-level={2} style={styles.section}>
        {p.title}
      </Text>
      {readFeedback}
      <Portfolio
        api={api}
        salon={salon}
        t={t}
        staffId={staffId}
        serviceIds={staff.serviceIds}
        editable={salon.role !== 'staff' || !!props.ownProfile}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      {error === t.error.network && !readError ? retry : null}
      {info ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {!form ? (
        <>
          <Card>
            {/* Task 339: the photo clients see next to the name. */}
            <View style={styles.photoRow}>
              {staff.photoUrl ? (
                <Image
                  source={{ uri: api.absoluteUrl(staff.photoUrl) }}
                  accessibilityLabel={fill(p.photoAlt, { name: staff.displayName })}
                  accessibilityIgnoresInvertColors
                  style={styles.photo}
                />
              ) : (
                <View style={[styles.photo, styles.initials]}>
                  <Text style={styles.initialsText}>{initials(staff.displayName)}</Text>
                </View>
              )}
              <View style={{ gap: 4, flexShrink: 1 }}>
                <Button
                  kind="secondary"
                  label={staff.photoUrl ? p.photoChange : p.photoAdd}
                  busy={busy && !removingPhoto}
                  onPress={() => run(pickPhoto)}
                />
                {staff.photoUrl && !removingPhoto ? (
                  <Button
                    kind="link"
                    label={p.photoRemove}
                    disabled={busy}
                    onPress={() => {
                      setInfo('');
                      setRemovingPhoto(true);
                    }}
                  />
                ) : null}
              </View>
            </View>
            {removingPhoto ? (
              <View style={{ gap: 4 }}>
                <Text style={styles.muted}>{p.photoRemoveAsk}</Text>
                <View style={styles.photoRow}>
                  <Button label={p.photoYes} busy={busy} onPress={() => run(removePhoto)} />
                  <Button
                    kind="secondary"
                    label={p.photoNo}
                    onPress={() => setRemovingPhoto(false)}
                  />
                </View>
              </View>
            ) : null}
            <Text style={styles.value}>{specialtyText || p.noSpecialty}</Text>
            <Text style={styles.muted}>{staff.bio ?? p.noBio}</Text>
            {!offered ? null : assignedCount ? (
              <Text style={styles.muted}>
                {fill(p.servicesCount, {
                  count: String(assignedCount),
                  all: String(offered.length),
                })}
              </Text>
            ) : (
              <Text style={styles.warn}>{p.noServices}</Text>
            )}
            <Text style={staff.active ? styles.muted : styles.warn}>
              {staff.active ? p.activeOn : p.activeOff}
            </Text>
          </Card>
          <Button
            kind="secondary"
            label={p.edit}
            disabled={busy}
            onPress={() => {
              setInfo('');
              setError('');
              setNameInvalid(false);
              setBioInvalid(false);
              setRejectedFields([]);
              setDraft({});
            }}
          />
        </>
      ) : (
        <Card>
          <View style={styles.field}>
            <View style={styles.switchRow}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.value}>{p.active}</Text>
                <Text style={styles.small}>{form.active ? p.activeOn : p.activeOff}</Text>
              </View>
              <Switch
                style={switchTouchTarget}
                accessibilityState={{ checked: form.active }}
                accessibilityLabel={p.active}
                accessibilityHint={p.activeAccessHint}
                value={form.active}
                onValueChange={(active) => editField('active', active)}
                trackColor={{ true: colors.accent, false: colors.line }}
              />
            </View>
            <Text style={styles.small}>{p.activeAccessHint}</Text>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>{p.name}</Text>
            <FormField
              error={
                rejectedFields.includes('displayName')
                  ? t.error.generic
                  : nameInvalid
                    ? nameError
                    : undefined
              }
              accessibilityLabel={p.name}
              value={form.displayName}
              maxLength={80}
              onChangeText={(displayName) => {
                if (displayName.trim() && displayName.trim().length <= 80) setNameInvalid(false);
                editField('displayName', displayName);
              }}
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>{p.bio}</Text>
            <FormField
              error={
                rejectedFields.includes('bio')
                  ? t.error.generic
                  : bioInvalid
                    ? t.services.problem.description
                    : undefined
              }
              accessibilityLabel={p.bio}
              value={form.bio}
              maxLength={500}
              multiline
              numberOfLines={3}
              onChangeText={(bio) => {
                if (bio.trim().length <= 500) setBioInvalid(false);
                editField('bio', bio);
              }}
              style={[styles.input, styles.multiline]}
            />
            <Text style={styles.small}>{p.bioHint}</Text>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>{p.specialties}</Text>
            <View style={styles.row}>
              {SPECIALTIES.map((code) => {
                const on = form.specialties.includes(code);
                return (
                  <Pressable
                    accessibilityLabel={p.names[code]}
                    key={code}
                    accessibilityRole="button"
                    aria-pressed={on}
                    accessibilityState={{ selected: on }}
                    onPress={() =>
                      setDraft(
                        (current) =>
                          current && {
                            ...current,
                            specialties: editChoice(
                              staff.specialties,
                              current.specialties,
                              code,
                              !on,
                              true,
                            ),
                          },
                      )
                    }
                    style={[styles.chip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && { color: colors.onAccent }]}>
                      {p.names[code]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.small}>{p.specialtiesHint}</Text>
            <FormField
              error={rejectedFields.includes('customSpecialty') ? t.error.generic : undefined}
              accessibilityLabel={p.custom}
              placeholder={p.customHint}
              value={form.customSpecialty}
              maxLength={40}
              onChangeText={(customSpecialty) => editField('customSpecialty', customSpecialty)}
              style={styles.input}
            />
          </View>

          {services && (
            <View style={styles.field}>
              <Text style={styles.label}>{p.services}</Text>
              <Text style={styles.small}>{p.servicesHint}</Text>
              {serviceChoices(services, [...staff.serviceIds, ...form.serviceIds]).map(
                (service) => {
                  const on = form.serviceIds.includes(service.id);
                  const label = service.active ? service.name : `${service.name} · ${p.hidden}`;
                  return (
                    <Pressable
                      key={service.id}
                      accessibilityRole="checkbox"
                      accessibilityLabel={label}
                      accessibilityState={{ checked: on }}
                      aria-checked={on}
                      onPress={() =>
                        setDraft(
                          (current) =>
                            current && {
                              ...current,
                              serviceIds: editChoice(
                                staff.serviceIds,
                                current.serviceIds,
                                service.id,
                                !on,
                              ),
                            },
                        )
                      }
                      style={styles.check}
                    >
                      <View style={[styles.box, on && styles.boxOn]}>
                        {on && <Text style={styles.tick}>✓</Text>}
                      </View>
                      <Text style={[styles.text, { flexShrink: 1 }]}>{label}</Text>
                    </Pressable>
                  );
                },
              )}
              {!services.some((s) => s.active && form.serviceIds.includes(s.id)) ? (
                <Text style={styles.warn}>{p.noServices}</Text>
              ) : null}
            </View>
          )}

          <View style={styles.row}>
            <Button
              label={p.save}
              disabled={loading || !!(draft?.serviceIds?.length && !services)}
              busy={busy}
              onPress={() => run(save)}
            />
            <Button kind="link" label={p.cancel} disabled={busy} onPress={() => setDraft(null)} />
          </View>
        </Card>
      )}
    </>
  );
}

/** Picking can finish after navigation. Only the still-open profile may start an upload. */
export async function uploadPickedStaffPhoto(
  signal: AbortSignal,
  upload: (blob: Blob, type: string) => Promise<unknown>,
) {
  if (signal.aborted) return 'canceled';
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.7,
  }).catch(() => null);
  if (signal.aborted || picked?.canceled) return 'canceled';
  if (!picked) return 'photoNoAccess';
  const asset = picked.assets[0];
  if (!asset) return 'canceled';
  const response = await fetch(asset.uri, { signal });
  if (signal.aborted) return 'canceled';
  const blob = await response.blob();
  if (signal.aborted) return 'canceled';
  if (blob.size > 3 * 1024 * 1024) return 'photoTooLarge';
  const type = checkedPhotoType(blob, asset.mimeType);
  if (!type) return 'photoBadType';
  await upload(blob, type);
  return signal.aborted ? 'canceled' : 'saved';
}

/** "Kasia Nowak" → "KN" — shown when there is no photo. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

const styles = themedStyles(() => ({
  photoRow: { flexDirection: 'row', gap: 12, alignItems: 'center', flexWrap: 'wrap' },
  photo: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.soft },
  initials: {
    width: 'auto',
    height: 'auto',
    minWidth: 72,
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initialsText: { fontSize: 22, fontWeight: '700', color: colors.muted },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  section: { marginTop: 8, fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  switchRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  field: { gap: 6, marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  value: { fontSize: 16, color: colors.ink, fontWeight: '600' },
  text: { fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  warn: { color: colors.danger, fontSize: 14 },
  info: { color: colors.ink, fontSize: 15 },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  multiline: { minHeight: 80, textAlignVertical: 'top' },
  chip: {
    maxWidth: '100%',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 15, color: colors.ink },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  box: {
    minWidth: 24,
    minHeight: 24,
    borderWidth: 2,
    borderColor: colors.accent,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tick: {
    color: colors.onAccent,
    fontWeight: '700',
  },
  boxOn: { backgroundColor: colors.accent },
}));
