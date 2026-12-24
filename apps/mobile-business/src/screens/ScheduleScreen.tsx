import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type TimeOffList,
  type WorkingHours,
} from '../api';
import { addDays, dayTitle, timeOffText, weekRows } from '../day';
import { useTeamRead } from '../team';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import {
  hasLocalEndpoints,
  hoursInput,
  timeOffStatus,
  timeOffRange,
  type TimeOffDraft,
  specialBody,
  specialInput,
  weeklyBody,
  weekInputs,
} from '../hours';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { StaffProfileSection } from './StaffProfileSection';

const scheduleReads = {
  hours: new SalonReadCache<WorkingHours>(),
  offs: new SalonReadCache<TimeOffList>(),
};

const Profile = memo(function Profile(props: Parameters<typeof StaffProfileSection>[0]) {
  return <StaffProfileSection {...props} />;
});

// The API replaces snapshots on edits. Keep expensive Intl formatting off the typing path.
function localizedRows<T extends object, R>(format: (snapshot: T, locale: Locale) => R) {
  const rows = new WeakMap<T, { locale: Locale; value: R }>();
  return (snapshot: T, locale: Locale) => {
    const cached = rows.get(snapshot);
    if (cached?.locale === locale) return cached.value;
    const value = format(snapshot, locale);
    rows.set(snapshot, { locale, value });
    return value;
  };
}

const weekDisplay = localizedRows((hours: WorkingHours, locale) => weekRows(hours, locale));
const specialDisplay = localizedRows((days: WorkingHours['overrides'], locale) =>
  days.map((day) => ({ day, title: dayTitle(day.date, locale) })),
);
const offDisplay = localizedRows((offs: TimeOffList, locale) =>
  offs.map((off) => ({ off, title: timeOffText(off, locale) })),
);

function sameWeek(hours: WorkingHours, days: WorkingHours['weekly']) {
  const saved = weekInputs(hours);
  const requested = weekInputs({ weekly: days });
  return Object.keys(saved).every((day) => saved[Number(day)] === requested[Number(day)]);
}

function offErrorField(error: unknown) {
  if (!(error instanceof ApiError) || error.status < 400 || error.status >= 500) return;
  return error.details.find(({ path }) => ['start', 'end', 'note'].includes(path))?.path;
}

/**
 * A specialist's schedule: weekly hours, special days and time off — the signed-in person's own,
 * or (task 95) anyone's from "Grafik zespołu". The owner or a manager changes the weekly hours
 * and time off here; a specialist only reads them (the server checks). Task 335: they also set
 * special hours for one date ("Dzień specjalny") and remove them. Task 326: from "Grafik
 * zespołu" the page starts with the specialist's profile (StaffProfileSection).
 */
export function ScheduleScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  staffId: string;
  /** Task 95: someone else's schedule, opened from "Grafik zespołu" (owner or manager). */
  staffName?: string;
  /** Opened through the permission-checked team management menu. */
  manageTeam?: boolean;
  ownProfile?: boolean;
  /** Task 326: the specialist's name was changed in their profile. */
  onRenamed?: (name: string) => void;
  /** Task 372: the specialist's profile or photo was saved. */
  onSaved?: () => void;
  /** Task 328: shown at the top when the page opens (a specialist was just added). */
  notice?: string;
  today: string;
  onBack: () => void;
}) {
  const { api, t, salon, staffId, onBack } = props;
  const s = t.schedule;
  const canEdit = salon.role !== 'staff' || props.manageTeam === true;
  const key = salonSelectionKey(salon) + ':' + staffId;
  const onRenamed = useCallback((name: string) => props.onRenamed?.(name), [props.onRenamed]);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(props.notice ?? '');
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  /** Time off being added; task 338: `part` = the hours of one day ("12:00–15:00"), null = whole days. */
  const [form, setForm, resetForm] = useFormDraft<TimeOffDraft | null>(
    `schedule.${staffId}.form`,
    null,
  );
  const [offProblem, setProblem] = useState('');
  const [offField, setOffField] = useState('end');
  function setOffProblem(message: string, field = 'end') {
    setProblem(message);
    setOffField(field);
  }
  const verifyWeek = useRef(false);
  const offErrorId = useId();
  const [removing, setRemoving] = useState<string | null>(null);
  const [weekEdits, setWeekEdits, resetWeek] = useFormDraft<Record<number, string> | null>(
    `schedule.${staffId}.week`,
    null,
  );
  const [badDay, setBadDay] = useState<number | null>(null);
  /** Task 335: "Dzień specjalny" — the date and the hours being typed, and what to fix. */
  const [special, setSpecial, resetSpecial] = useFormDraft<{
    date: string;
    text?: string;
    carryFromDate?: string;
  } | null>(`schedule.${staffId}.special`, null);
  // Restored drafts merge edits with server values for untouched fields.
  // Clear before the mount reads, without reloading as the user types.
  const [restoring] = useState(Boolean(weekEdits || special || form));
  useEffect(() => {
    if (!props.manageTeam || restoring) {
      scheduleReads.hours.clear(salon);
      scheduleReads.offs.clear(salon);
    }
  }, [salon, props.manageTeam, restoring]);

  const hoursRead = useTeamRead(
    useCallback(
      () =>
        scheduleReads.hours.read(
          salon,
          () => withNetworkTimeout(api.workingHours(salon.orgId, salon.locationId, staffId)),
          key,
        ),
      [api, salon, staffId, key],
    ),
    t,
  );
  const offRead = useTeamRead(
    useCallback(
      () =>
        scheduleReads.offs.read(
          salon,
          () => withNetworkTimeout(api.timeOff(salon.orgId, salon.locationId, staffId)),
          key,
        ),
      [api, salon, staffId, key],
    ),
    t,
  );
  const { data: hours, setData: setHours } = hoursRead;
  const { data: offs, setData: setOffs } = offRead;
  const loadError = hoursRead.error || offRead.error;
  const week = weekEdits && hours ? { ...weekInputs(hours), ...weekEdits } : null;
  const savedHours = special && hours ? specialInput(hours, special.date) : '';
  const carriedHours =
    special?.carryFromDate && hours ? specialInput(hours, special.carryFromDate) : '';
  const specialText = special?.text ?? (savedHours || carriedHours);
  const [specialProblem, setSpecialProblem] = useState<'empty' | 'bad' | null>(null);
  const [removingSpecial, setRemovingSpecial] = useState<string | null>(null);

  // Android "back" closes the schedule instead of the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const failedWrite = useRef<'hours' | 'offs'>('hours');
  async function run(
    section: 'hours' | 'offs',
    action: () => Promise<void | false>,
    done: string,
    onSuccess?: () => void,
  ) {
    if (!canEdit || writing.current) return;
    writing.current = true;
    // Verification reads must reach the server, even after an uncertain write.
    scheduleReads[section].clear(salon);
    setBusy(true);
    setError('');
    setInfo('');
    try {
      if ((await action()) === false) return;
      onSuccess?.();
      setInfo(done);
    } catch (e) {
      failedWrite.current = section;
      setError(errorText(e, t) || t.error.network);
    } finally {
      scheduleReads[section].clear(salon);
      writing.current = false;
      setBusy(false);
    }
  }

  async function save() {
    if (!form || !hours) return;
    const result = timeOffRange(hours, form);
    if (!result.ok) {
      const messages = {
        outside: t.newVisit.problem.outsideHours,
        invalid: s.badOffHours,
        badRange: s.badRange,
      };
      return setOffProblem(messages[result.problem]);
    }
    setOffProblem('');
    const note = form.note.trim();
    const body = { ...result.range, ...(note ? { note } : {}) };
    await run(
      'offs',
      async () => {
        // A previous POST may have succeeded even if its response never reached the phone.
        const existing = await withNetworkTimeout(
          api.timeOff(salon.orgId, salon.locationId, staffId),
        );
        const status = timeOffStatus(existing, body, hours.timezone);
        if (status !== 'available') {
          setOffs(existing);
          if (status === 'saved') return;
          setOffProblem(t.touch.overlap);
          return false;
        }
        try {
          const added = await withNetworkTimeout(
            api.addTimeOff(salon.orgId, salon.locationId, staffId, body),
          );
          setOffs([...existing, added].sort((a, b) => a.start.localeCompare(b.start)));
        } catch (e) {
          const field = offErrorField(e);
          if (field) {
            setOffProblem(errorText(e, t) || t.error.network, field);
            return false;
          }
          throw e;
        }
      },
      s.added,
      resetForm,
    );
  }

  async function saveWeek() {
    if (!week) return;
    const body = weeklyBody(week);
    if (!body.ok) return setBadDay(body.weekday);
    setBadDay(null);
    await run(
      'hours',
      async () => {
        if (verifyWeek.current) {
          const current = await withNetworkTimeout(
            api.workingHours(salon.orgId, salon.locationId, staffId),
          );
          if (sameWeek(current, body.days)) {
            setHours(current);
            verifyWeek.current = false;
            return;
          }
        }
        try {
          setHours(
            await withNetworkTimeout(
              api.setWorkingHours(salon.orgId, salon.locationId, staffId, body.days),
            ),
          );
          verifyWeek.current = false;
        } catch (e) {
          verifyWeek.current =
            !(e instanceof ApiError) || e.status < 300 || e.status === 408 || e.status >= 500;
          if (!verifyWeek.current && e instanceof ApiError) {
            // The request omits days off, so the array index is not the weekday.
            for (const { path } of e.details) {
              const match = /^days\.(\d+)(?:\.|$)/.exec(path);
              const day = match && body.days[Number(match[1])];
              if (!day) continue;
              setBadDay(day.weekday);
              return false;
            }
          }
          throw e;
        }
      },
      s.weekSaved,
      resetWeek,
    );
  }

  async function saveSpecial() {
    if (!special || !hours) return;
    const body = specialBody(specialText);
    if (!body.ok) return setSpecialProblem(body.problem);
    if (!body.intervals.every((shift) => hasLocalEndpoints(special.date, shift, hours.timezone)))
      return setSpecialProblem('bad');
    setSpecialProblem(null);
    await run(
      'hours',
      () =>
        api
          .setSpecialDay(salon.orgId, salon.locationId, staffId, special.date, body.intervals)
          .then(setHours),
      s.specialSaved,
      resetSpecial,
    );
  }

  /** ‹ › move the special day; never before today. The field shows that day's hours, if any. */
  const shiftSpecial = (days: number) => {
    if (!special || !hours) return;
    let date = addDays(special.date, days);
    if (date < props.today) date = props.today;
    if (date === special.date) return;
    setSpecialProblem(null);
    if (specialInput(hours, date)) {
      setSpecial({ date });
    } else if (special.text === undefined && savedHours) {
      // Carry the previous hours by date so a return to the editor reads their latest value.
      setSpecial({ date, carryFromDate: special.date });
    } else {
      setSpecial({ ...special, date });
    }
  };

  const shift = (key: 'from' | 'to', days: number) => {
    if (!form) return;
    setOffProblem('');
    const next = { ...form, [key]: addDays(form[key], days) };
    // "From" never goes before today; "to" follows "from" forward.
    if (next.from < props.today) next.from = props.today;
    if (next.to < next.from) next.to = next.from;
    setForm(next);
  };

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View style={styles.row}>
        <Button kind="link" label={s.back} onPress={onBack} />
      </View>
      <Heading>{props.staffName ? fill(s.staffTitle, { name: props.staffName }) : s.title}</Heading>
      <Text style={styles.muted}>{salon.locationName}</Text>
      {props.staffName && canEdit ? (
        <Profile
          api={api}
          t={t}
          salon={salon}
          staffId={staffId}
          ownProfile={props.ownProfile}
          onRenamed={onRenamed}
          onSaved={props.onSaved}
        />
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {error === t.error.network && !loadError ? (
        <Button
          kind="secondary"
          label={t.day.refresh}
          disabled={busy}
          onPress={() => {
            setError('');
            void (failedWrite.current === 'offs' ? offRead : hoursRead).reload();
          }}
        />
      ) : null}
      {loadError ? (
        <>
          <ErrorText>{loadError}</ErrorText>
          <Button
            kind="secondary"
            label={t.day.refresh}
            disabled={busy}
            onPress={() => {
              if (hoursRead.error) void hoursRead.reload();
              if (offRead.error) void offRead.reload();
            }}
          />
        </>
      ) : null}
      {info ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.info}>
          {info}
        </Text>
      ) : null}

      {hours ? (
        <>
          <Text style={styles.section}>{s.week}</Text>
          {canEdit && week ? (
            <Card>
              <Text style={styles.small}>{s.weekHint}</Text>
              {weekDisplay(hours, props.locale).map((d) => (
                <View key={d.weekday} style={styles.dateRow}>
                  <Text style={styles.dayName}>{d.name}</Text>
                  <FormField
                    error={badDay === d.weekday ? fill(s.badHours, { day: d.name }) : undefined}
                    editable={!busy}
                    accessibilityLabel={d.name}
                    placeholder={s.dayOff}
                    value={week[d.weekday] ?? ''}
                    maxLength={80}
                    onChangeText={(text) => {
                      if (badDay === d.weekday) setBadDay(null);
                      setWeekEdits({ ...weekEdits, [d.weekday]: text });
                    }}
                    style={styles.input}
                  />
                </View>
              ))}
              <View style={styles.row}>
                <Button label={s.saveWeek} busy={busy} onPress={() => void saveWeek()} />
                <Button
                  kind="link"
                  disabled={busy}
                  label={s.cancel}
                  onPress={() => {
                    resetWeek();
                    setBadDay(null);
                  }}
                />
              </View>
            </Card>
          ) : (
            <Card>
              {weekDisplay(hours, props.locale).map((d) => (
                <View key={d.weekday} style={styles.dayRow}>
                  <Text style={styles.dayName}>{d.name}</Text>
                  <Text style={d.hours ? styles.value : styles.muted}>{d.hours ?? s.dayOff}</Text>
                </View>
              ))}
            </Card>
          )}
          {!canEdit ? (
            <Text style={styles.small}>{s.readOnly}</Text>
          ) : !week ? (
            <Button
              kind="secondary"
              label={s.editWeek}
              onPress={() => {
                setInfo('');
                setWeekEdits({});
              }}
            />
          ) : null}

          {hours.overrides.length > 0 || canEdit ? (
            <Text style={styles.section}>{s.special}</Text>
          ) : null}
          {hours.overrides.length > 0 ? (
            <Card>
              {specialDisplay(hours.overrides, props.locale).map(({ day: o, title }) => (
                <View key={o.date} style={styles.specialRow}>
                  <View style={styles.dayRow}>
                    <Text style={styles.dayName}>{title}</Text>
                    <Text style={o.intervals.length ? styles.value : styles.muted}>
                      {o.intervals.length ? hoursInput(o.intervals) : s.dayOff}
                    </Text>
                  </View>
                  {/* Task 335: the date gets the usual weekly hours back. */}
                  {canEdit && removingSpecial === o.date ? (
                    <View style={styles.row}>
                      <Text style={styles.muted}>{s.specialRemoveAsk}</Text>
                      <Button
                        kind="secondary"
                        label={s.no}
                        onPress={() => setRemovingSpecial(null)}
                      />
                      <Button
                        label={s.yes}
                        busy={busy}
                        onPress={() =>
                          void run(
                            'hours',
                            () =>
                              api.removeSpecialDay(salon.orgId, salon.locationId, staffId, o.date),
                            s.specialRemoved,
                            () => {
                              setHours(
                                (current) =>
                                  current && {
                                    ...current,
                                    overrides: current.overrides.filter(
                                      (day) => day.date !== o.date,
                                    ),
                                  },
                              );
                              setRemovingSpecial(null);
                            },
                          )
                        }
                      />
                    </View>
                  ) : canEdit ? (
                    <View style={styles.row}>
                      <Button
                        kind="link"
                        label={s.specialRemove}
                        a11yLabel={`${s.specialRemove}: ${title}`}
                        onPress={() => {
                          setInfo('');
                          setRemovingSpecial(o.date);
                        }}
                      />
                    </View>
                  ) : null}
                </View>
              ))}
            </Card>
          ) : null}
          {canEdit && !special ? (
            <Button
              kind="secondary"
              label={s.specialAdd}
              onPress={() => {
                setInfo('');
                setSpecialProblem(null);
                setSpecial({ date: props.today });
              }}
            />
          ) : null}
          {canEdit && special ? (
            <Card>
              <View style={styles.dateRow}>
                <Text style={styles.label}>{s.specialDay}</Text>
                <View style={styles.row}>
                  <Button
                    kind="secondary"
                    label="‹"
                    a11yLabel={`${s.specialDay}: ${s.earlier}`}
                    disabled={busy || special.date <= props.today}
                    onPress={() => shiftSpecial(-1)}
                  />
                  <Text style={styles.value}>{dayTitle(special.date, props.locale)}</Text>
                  <Button
                    kind="secondary"
                    label="›"
                    a11yLabel={`${s.specialDay}: ${s.later}`}
                    disabled={busy}
                    onPress={() => shiftSpecial(1)}
                  />
                </View>
              </View>
              <View style={styles.dateRow}>
                <Text style={styles.label}>{s.specialHours}</Text>
                <FormField
                  error={
                    specialProblem
                      ? specialProblem === 'empty'
                        ? s.specialEmpty
                        : s.specialBad
                      : undefined
                  }
                  editable={!busy}
                  accessibilityLabel={s.specialHours}
                  placeholder="10:00–14:00"
                  value={specialText}
                  maxLength={80}
                  onChangeText={(text) => {
                    setSpecialProblem(null);
                    setSpecial({ date: special.date, text });
                  }}
                  style={styles.input}
                />
                <Text style={styles.small}>{s.specialHint}</Text>
              </View>
              <View style={styles.row}>
                <Button label={s.specialSave} busy={busy} onPress={() => void saveSpecial()} />
                <Button
                  kind="link"
                  disabled={busy}
                  label={s.cancel}
                  onPress={() => {
                    resetSpecial();
                    setSpecialProblem(null);
                  }}
                />
              </View>
            </Card>
          ) : null}
        </>
      ) : null}
      {offs ? (
        <>
          <Text style={styles.section}>{s.timeOff}</Text>
          {offs.length === 0 ? (
            <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
              {s.noTimeOff}
            </Text>
          ) : null}
          {offDisplay(offs, props.locale).map(({ off: o, title }) => (
            <Card key={o.id}>
              <Text style={styles.value}>{title}</Text>
              {o.note ? <Text style={styles.muted}>{o.note}</Text> : null}
              {canEdit && removing === o.id ? (
                <View style={styles.row}>
                  <Text style={styles.muted}>{s.removeAsk}</Text>
                  <Button kind="secondary" label={s.no} onPress={() => setRemoving(null)} />
                  <Button
                    label={s.yes}
                    busy={busy}
                    onPress={() =>
                      void run(
                        'offs',
                        async () => {
                          try {
                            await api.removeTimeOff(salon.orgId, salon.locationId, staffId, o.id);
                          } catch (e) {
                            const latest = await offRead.reload();
                            if (!latest || latest.some((off) => off.id === o.id)) throw e;
                          }
                        },
                        t.blocks.removed,
                        () => {
                          setOffs((current) => current && current.filter((off) => off.id !== o.id));
                          setRemoving(null);
                        },
                      )
                    }
                  />
                </View>
              ) : canEdit ? (
                <View style={styles.row}>
                  <Button
                    kind="link"
                    label={s.remove}
                    a11yLabel={`${s.remove}: ${title}`}
                    onPress={() => setRemoving(o.id)}
                  />
                </View>
              ) : null}
            </Card>
          ))}

          {hours && canEdit && !form ? (
            <Button
              kind="secondary"
              label={s.add}
              onPress={() => {
                setInfo('');
                setOffProblem('');
                setForm({ from: props.today, to: props.today, note: '', part: null });
              }}
            />
          ) : null}
          {hours && canEdit && form ? (
            <Card>
              {/* Task 338: whole days, or a few hours of one day. */}
              <View style={[styles.row, { marginBottom: 8 }]}>
                <Button
                  kind={form.part === null ? 'primary' : 'secondary'}
                  selected={form.part === null}
                  disabled={busy}
                  label={s.wholeDays}
                  onPress={() => {
                    setOffProblem('');
                    setForm({ ...form, part: null });
                  }}
                />
                <Button
                  kind={form.part !== null ? 'primary' : 'secondary'}
                  selected={form.part !== null}
                  disabled={busy}
                  label={s.partDay}
                  onPress={() => {
                    setOffProblem('');
                    setForm({ ...form, to: form.from, part: form.part ?? '' });
                  }}
                />
              </View>
              {(form.part !== null ? (['from'] as const) : (['from', 'to'] as const)).map((key) => {
                // Task 338: one day ("Dzień") for a part of a day, "Od"/"Do" for whole days.
                const label = form.part !== null ? s.specialDay : key === 'from' ? s.from : s.to;
                const invalid =
                  form.part === null &&
                  !!offProblem &&
                  offField === (key === 'from' ? 'start' : 'end');
                return (
                  <View
                    key={key}
                    role="group"
                    accessibilityLabel={label}
                    aria-invalid={invalid}
                    aria-describedby={invalid ? offErrorId : undefined}
                    style={[styles.dateRow, invalid && styles.invalidDate]}
                  >
                    <Text style={styles.label}>{label}</Text>
                    <View style={styles.row}>
                      <Button
                        kind="secondary"
                        label="‹"
                        a11yLabel={`${label}: ${s.earlier}`}
                        disabled={busy || form[key] <= (key === 'from' ? props.today : form.from)}
                        onPress={() => shift(key, -1)}
                      />
                      <Text style={styles.value}>{dayTitle(form[key], props.locale)}</Text>
                      <Button
                        kind="secondary"
                        label="›"
                        a11yLabel={`${label}: ${s.later}`}
                        disabled={busy}
                        onPress={() => shift(key, 1)}
                      />
                    </View>
                    {invalid ? <ErrorText nativeID={offErrorId}>! {offProblem}</ErrorText> : null}
                  </View>
                );
              })}
              {form.part !== null ? (
                <View style={styles.dateRow}>
                  <Text style={styles.label}>{s.offHours}</Text>
                  <FormField
                    error={offField !== 'note' ? offProblem : undefined}
                    editable={!busy}
                    accessibilityLabel={s.offHours}
                    placeholder="12:00–15:00"
                    value={form.part}
                    maxLength={20}
                    onChangeText={(part) => {
                      setOffProblem('');
                      setForm({ ...form, part });
                    }}
                    style={styles.input}
                  />
                </View>
              ) : null}
              <FormField
                error={offField === 'note' ? offProblem : undefined}
                editable={!busy}
                accessibilityLabel={s.note}
                placeholder={s.note}
                value={form.note}
                maxLength={200}
                onChangeText={(note) => {
                  if (offField === 'note') setOffProblem('');
                  setForm({ ...form, note });
                }}
                style={styles.input}
              />
              <View style={styles.row}>
                <Button label={s.save} busy={busy} onPress={() => void save()} />
                <Button
                  kind="link"
                  disabled={busy}
                  label={s.cancel}
                  onPress={() => {
                    resetForm();
                    setError('');
                  }}
                />
              </View>
            </Card>
          ) : null}
        </>
      ) : !hours && !loadError ? (
        <Text style={styles.muted}>{t.loading}</Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 12 },
  row: { maxWidth: '100%', flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  section: { marginTop: 8, fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  dayRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: 12,
    rowGap: 2,
    paddingVertical: 4,
  },
  dayName: { maxWidth: '100%', fontSize: 15, color: colors.ink, textTransform: 'capitalize' },
  dateRow: { gap: 4, marginBottom: 8 },
  invalidDate: { borderWidth: 1, borderColor: colors.danger, padding: 8, borderRadius: 12 },
  specialRow: { paddingVertical: 2 },
  label: { fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  value: { maxWidth: '100%', fontSize: 15, color: colors.ink, flexShrink: 1 },
  muted: { maxWidth: '100%', color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  info: { color: colors.ink, fontSize: 15 },
  input: {
    minWidth: 0,
    maxWidth: '100%',
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
});
