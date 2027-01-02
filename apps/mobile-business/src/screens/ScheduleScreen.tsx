import { clockText } from '../american';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
import { saveHours, type HoursQuestion } from '../../../shared/hoursWarning';
import { hoursWarningWords } from '../../../shared/hoursWarningWords';
import { mayInColumn, type MyRights } from '../newVisit';
import { VisitScreen } from './VisitScreen';
import { BottomSheet, SaveBar, useBackButton, useLeaveCheck } from './SaveBar';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type TimeOffList,
  type WorkingHours,
} from '../api';
import { validShiftIntervals } from '../outsideHours';
import {
  isScheduleDate,
  salonFormatter,
  shortDay,
  timeIn,
  dateRange,
  dayTitle,
  timeOffText,
  weekRows,
} from '../day';
import { useTeamRead } from '../team';
import { errorText } from '../errors';
import { pendingRequest, type PendingRequest, unconfirmedWrite } from '../guard';
import { fill, type Dictionary } from '../i18n';
import {
  addBreak,
  DEFAULT_HOURS,
  hasLocalEndpoints,
  hoursInput,
  type Interval,
  joinDay,
  likeMonday,
  pickDate,
  splitDay,
  timeOffStatus,
  timeOffRange,
  type TimeOffDraft,
  specialBody,
  specialInput,
  weeklyBody,
  weekInputs,
} from '../hours';
import { VisitsInTheWay } from '../VisitsInTheWay';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { monthStart } from '../week';
import { BreakForm, HoursRow } from './HoursRow';
import { MonthCalendar } from './MonthCalendar';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { StaffProfileSection } from './StaffProfileSection';
import { themedStyles } from '../theme';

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

// Never display or edit a partial snapshot as if the missing days were days off.
async function requestHours(request: Promise<WorkingHours>) {
  const hours = await withNetworkTimeout(request);
  if (
    !hours?.timezone ||
    !salonFormatter(hours.timezone, {}) ||
    !Array.isArray(hours.weekly) ||
    !Array.isArray(hours.overrides) ||
    !hours.weekly.every(
      (day) =>
        Number.isInteger(day?.weekday) &&
        day.weekday >= 1 &&
        day.weekday <= 7 &&
        validShiftIntervals(day.intervals),
    ) ||
    !hours.overrides.every((day) => isScheduleDate(day?.date) && validShiftIntervals(day.intervals))
  )
    throw new Error('Incomplete working hours');
  return hours;
}

function displayableTimeOff(off: TimeOffList[number]) {
  const local = (value: string) =>
    typeof value === 'string' &&
    isScheduleDate(value.slice(0, 10)) &&
    /^T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.slice(10));
  return off?.id && local(off.start) && local(off.end);
}

async function requestTimeOff(request: Promise<TimeOffList>) {
  const list = await withNetworkTimeout(request);
  // Comparing absences across a clock change also needs their absolute times.
  if (
    !Array.isArray(list) ||
    !list.every(
      (off) => displayableTimeOff(off) && Date.parse(off.startsAt) < Date.parse(off.endsAt),
    )
  )
    throw new Error('Incomplete time off');
  return list;
}

function sameWeek(hours: WorkingHours, days: WorkingHours['weekly']) {
  const saved = weekInputs(hours);
  const requested = weekInputs({ weekly: days });
  return Object.keys(saved).every((day) => saved[Number(day)] === requested[Number(day)]);
}

/** Hours by hand kept before the pickers may not be readable: the saved ones are shown then. */
function readableEdits(edits: Record<number, string> | null) {
  return Object.fromEntries(
    Object.entries(edits ?? {}).filter(([, text]) => text === '' || splitDay(text)),
  ) as Record<number, string>;
}

function offErrorField(error: unknown) {
  if (!(error instanceof ApiError) || error.status < 400 || error.status >= 500) return;
  return error.details.find(({ path }) => ['start', 'end', 'note'].includes(path))?.path;
}

/**
 * A specialist's schedule: weekly hours, special days and time off — the signed-in person's own,
 * or (task 95) anyone's from "Grafik zespołu". The owner or a manager changes the weekly hours
 * and time off here; a specialist only reads them (the server checks). Task 335: they also set
 * special hours for one date ("Inne godziny") and remove them. The hours are picked, not typed;
 * "Wolne lub urlop" is a page of its own with a month to pick the days from. Task 326: from
 * "Grafik zespołu" the specialist's profile (StaffProfileSection) is below the schedule.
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
  rights?: MyRights | null;
  mineId?: string | null;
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
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [question, setQuestion] = useState<HoursQuestion | null>(null);
  const visitChanged = useRef(false);
  const [visitId, setVisitId] = useState<string | null>(null);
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
  /** Visits on the days off being added. */
  const [covered, setCovered] = useState<{ count?: number } | null>(null);
  // Exactly these days off were agreed to. Any change of the form asks again.
  const agreed = useRef('');
  /** Days off sent without an answer: sent again with the same key, never added twice. */
  const unanswered = useRef<PendingRequest | null>(null);
  const verifyWeek = useRef(false);
  const offErrorId = useId();
  const [removing, setRemoving] = useState<string | null>(null);
  const [weekEdits, setWeekEdits, resetWeek] = useFormDraft<Record<number, string> | null>(
    `schedule.${staffId}.week`,
    null,
  );
  const [badDay, setBadDay] = useState<number | null>(null);
  /** Task 335: "Inne godziny" — the date (none picked yet: `picked` is false) and its hours. */
  const [special, setSpecial, resetSpecial] = useFormDraft<{
    date: string;
    text?: string;
    picked?: boolean;
  } | null>(`schedule.${staffId}.special`, null);
  const [addingBreak, setAddingBreak] = useState(false);
  /** The month on screen; null = the month of the picked day. */
  const [shownMonth, setShownMonth] = useState<string | null>(null);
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
          () => requestHours(api.workingHours(salon.orgId, salon.locationId, staffId)),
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
          () => requestTimeOff(api.timeOff(salon.orgId, salon.locationId, staffId)),
          key,
        ),
      [api, salon, staffId, key],
    ),
    t,
  );
  const { data: hours, setData: setHours } = hoursRead;
  const { data: offs, setData: setOffs } = offRead;
  const loadError = hoursRead.error || offRead.error;
  const savedWeek = hours && weekInputs(hours);
  const week = savedWeek && { ...savedWeek, ...readableEdits(weekEdits) };
  const weekChanged =
    !!week &&
    !!savedWeek &&
    Object.keys(week).some((d) => week[Number(d)] !== savedWeek[Number(d)]);
  /** The date's own hours if it has them, else the usual ones of that weekday. */
  const usualText =
    special && hours
      ? specialInput(hours, special.date) ||
        weekInputs(hours)[new Date(special.date).getUTCDay() || 7] ||
        DEFAULT_HOURS
      : '';
  const specialText = special?.text && splitDay(special.text) ? special.text : usualText;
  const [specialProblem, setSpecialProblem] = useState(false);
  const [removingSpecial, setRemovingSpecial] = useState<string | null>(null);

  /** The open page of "Wolne lub urlop". */
  const page =
    !canEdit || !hours
      ? null
      : special
        ? 'hours'
        : !form
          ? null
          : form.part === null
            ? 'off'
            : 'part';
  function closePage() {
    setForm(null);
    setSpecial(null);
    setAddingBreak(false);
    setShownMonth(null);
    setSpecialProblem(false);
    setOffProblem('');
  }
  const check = useLeaveCheck({
    t,
    dirty: canEdit && weekChanged,
    what: t.settings.changed.hours,
    busy,
    save: saveWeek,
    discard: () => {
      resetWeek();
      setBadDay(null);
    },
  });
  function goBack() {
    if (page) {
      if (writing.current) return;
      setError('');
      closePage();
    } else check.leave(onBack);
  }
  useBackButton(goBack, !question);

  const failedWrite = useRef<'hours' | 'offs'>('hours');
  async function run(
    section: 'hours' | 'offs',
    action: (...confirmation: [] | [string]) => Promise<void | false>,
    done: string,
    onSuccess?: () => void,
  ): Promise<boolean> {
    if (!canEdit || writing.current) return false;
    writing.current = true;
    // Verification reads must reach the server, even after an uncertain write.
    scheduleReads[section].clear(salon);
    setBusy(true);
    setError('');
    setInfo('');
    try {
      const saved = section === 'hours' ? await saveHours(action, setQuestion) : await action();
      if (saved === false) return false;
      onSuccess?.();
      setInfo(done);
      return true;
    } catch (e) {
      failedWrite.current = section;
      setError(errorText(e, t) || t.error.network);
      return false;
    } finally {
      scheduleReads[section].clear(salon);
      writing.current = false;
      setBusy(false);
    }
  }

  async function save(anyway = false) {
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
    const days = JSON.stringify(body);
    if (anyway) agreed.current = days;
    const add = async (checkAppointments: boolean) => {
      const off = { ...body, ...(checkAppointments ? { checkAppointments } : {}) };
      const attempt = pendingRequest(unanswered.current, 'off', [staffId, off]);
      unanswered.current = attempt;
      try {
        const added = await withNetworkTimeout(
          api.addTimeOff(salon.orgId, salon.locationId, staffId, off, attempt.key),
        );
        if (!displayableTimeOff(added)) throw new Error('Incomplete saved time off');
        unanswered.current = null;
        return added;
      } catch (e) {
        if (!unconfirmedWrite(e) && !(e instanceof ApiError && e.code === 'REQUEST_IN_PROGRESS'))
          unanswered.current = null;
        throw e;
      }
    };
    await run(
      'offs',
      async () => {
        // A previous POST may have succeeded even if its response never reached the phone.
        const existing = await requestTimeOff(api.timeOff(salon.orgId, salon.locationId, staffId));
        if (!mounted.current) return false;
        setOffs(existing);
        const status = timeOffStatus(existing, body, hours.timezone);
        if (status !== 'available') {
          // Seen in the list: the next identical days off are new ones.
          unanswered.current = null;
          if (status === 'saved') return;
          setOffProblem(t.touch.overlap);
          return false;
        }
        try {
          const added = await add(agreed.current !== days).catch((e: unknown) => {
            // Someone who may add days off but not see these visits cannot be told about them.
            if (
              mounted.current &&
              salon.role === 'staff' &&
              e instanceof ApiError &&
              e.status === 403
            )
              return add(false);
            throw e;
          });
          setOffs([...existing, added].sort((a, b) => a.start.localeCompare(b.start)));
        } catch (e) {
          if (e instanceof ApiError && e.code === 'APPOINTMENTS_IN_THE_WAY') {
            setCovered({ count: e.affectedCount });
            return false;
          }
          const field = offErrorField(e);
          if (field) {
            setOffProblem(errorText(e, t) || t.error.network, field);
            return false;
          }
          throw e;
        }
      },
      s.added,
      () => {
        resetForm();
        setShownMonth(null);
      },
    );
  }

  async function saveWeek(): Promise<boolean> {
    if (!week) return false;
    const body = weeklyBody(week);
    if (!body.ok) {
      setBadDay(body.weekday);
      return false;
    }
    setBadDay(null);
    return run(
      'hours',
      async (...confirmation) => {
        if (verifyWeek.current) {
          const current = await requestHours(
            api.workingHours(salon.orgId, salon.locationId, staffId),
          );
          if (!mounted.current) return false;
          if (sameWeek(current, body.days)) {
            setHours(current);
            verifyWeek.current = false;
            return;
          }
        }
        try {
          setHours(
            await requestHours(
              api.setWorkingHours(
                salon.orgId,
                salon.locationId,
                staffId,
                body.days,
                ...confirmation,
              ),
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
    if (!body.ok) return setSpecialProblem(true);
    if (!body.intervals.every((shift) => hasLocalEndpoints(special.date, shift, hours.timezone)))
      return setSpecialProblem(true);
    setSpecialProblem(false);
    await run(
      'hours',
      (...confirmation) =>
        requestHours(
          api.setSpecialDay(
            salon.orgId,
            salon.locationId,
            staffId,
            special.date,
            body.intervals,
            ...confirmation,
          ),
        ).then(setHours),
      s.specialSaved,
      () => {
        resetSpecial();
        // The reason typed on the other tabs goes with the page.
        resetForm();
        setShownMonth(null);
      },
    );
  }

  function changeWeek(next: Record<number, string>) {
    if (!savedWeek) return;
    const edits = Object.fromEntries(
      Object.entries(next).filter(([day, text]) => text !== savedWeek[Number(day)]),
    ) as Record<number, string>;
    setInfo('');
    setWeekEdits(Object.keys(edits).length > 0 ? edits : null);
  }

  function changeDay(weekday: number, text: string) {
    if (!week) return;
    if (badDay === weekday) setBadDay(null);
    changeWeek({ ...week, [weekday]: text });
  }

  function toggleDay(weekday: number, on: boolean) {
    if (!week || !savedWeek) return;
    // A day that starts working gets its own saved hours, else those of the first working day.
    const example = [1, 2, 3, 4, 5, 6, 7].map((day) => week[day]).find((text) => text);
    changeDay(weekday, on ? savedWeek[weekday] || example || DEFAULT_HOURS : '');
  }

  function copyMonday() {
    if (!week) return;
    const next = likeMonday(week);
    changeWeek(next);
    // A day whose own break does not fit in Monday's hours is said at once, not only on saving.
    const body = weeklyBody(next);
    setBadDay(body.ok ? null : body.weekday);
  }

  function openPage(next: 'off' | 'part' | 'hours') {
    if (!hours) return;
    setInfo('');
    setError('');
    setOffProblem('');
    setSpecialProblem(false);
    setAddingBreak(false);
    const from = special?.date ?? form?.from ?? props.today;
    const picked = special ? special.picked !== false : form ? form.picked !== false : false;
    if (next === 'hours') {
      setSpecial({ date: from, picked });
      return;
    }
    setSpecial(null);
    setForm({
      from,
      to: next === 'off' && !special && form ? form.to : from,
      note: form?.note ?? '',
      part: next === 'off' ? null : '12:00–15:00',
      picked,
    });
  }

  const removeBreak = (text: string, index: number) => {
    const day = splitDay(text);
    return day ? joinDay({ ...day, breaks: day.breaks.filter((_, i) => i !== index) }) : text;
  };
  const withTimes = (text: string, times: Interval) =>
    joinDay({ breaks: splitDay(text)?.breaks ?? [], start: times.start, end: times.end });

  const messages = (
    <>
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
    </>
  );

  const title = (
    <>
      <View style={styles.row}>
        <Button kind="link" disabled={!!page && busy} label={s.back} onPress={goBack} />
      </View>
      <Heading>{props.staffName ? fill(s.staffTitle, { name: props.staffName }) : s.title}</Heading>
    </>
  );

  if (question && hours) {
    const words = hoursWarningWords[props.locale];
    const visits = question.visits;
    const back = () => question.answer(false);
    if (visitId) {
      return (
        <VisitScreen
          api={api}
          t={t}
          locale={props.locale}
          salon={salon}
          id={visitId}
          timeZone={hours.timezone}
          ownStaffId={props.mineId}
          canChange={
            salon.role !== 'staff' ||
            mayInColumn(
              props.rights ?? null,
              props.mineId ?? null,
              staffId,
              'changeOwnAppointments',
            )
          }
          lookOnly={
            salon.role === 'staff' &&
            staffId !== props.mineId &&
            !props.rights?.permissions.manageAllAppointments
          }
          onBack={() => {
            setVisitId(null);
            if (visitChanged.current) back();
          }}
          onChanged={() => {
            visitChanged.current = true;
          }}
        />
      );
    }
    return (
      <BottomSheet
        title={visits ? words.title + ' (' + visits.length + ')' : words.title}
        closeLabel={s.cancel}
        onClose={back}
      >
        {visits?.map(({ id, startAt, endAt }) => {
          const label =
            shortDay(startAt, hours.timezone, props.locale) +
            ' · ' +
            timeIn(startAt, hours.timezone) +
            '–' +
            timeIn(endAt, hours.timezone);
          return (
            <Button
              key={id}
              kind="secondary"
              label={label}
              a11yLabel={words.open + ', ' + label}
              onPress={() => {
                visitChanged.current = false;
                setVisitId(id);
              }}
            />
          );
        })}
        <Button label={words.save} onPress={() => question.answer(true)} />
        <Button label={s.cancel} kind="secondary" onPress={back} />
      </BottomSheet>
    );
  }

  if (page && hours) {
    const date = special ? special.date : form!.from;
    const last = special || form!.part !== null ? date : form!.to;
    const picked = (special ? special.picked : form!.picked) !== false;
    const dateProblem = page === 'off' && offProblem && offField !== 'note' ? offProblem : '';
    // Kept as typed before the pickers, or in the wrong order: still two times to correct.
    const partDay = splitDay(form?.part ?? '') ?? { start: '12:00', end: '15:00' };
    return (
      <View style={styles.page}>
        <ScrollView
          key="absence"
          contentContainerStyle={styles.screen}
          keyboardShouldPersistTaps="handled"
        >
          {title}
          {messages}
          <View accessibilityRole="tablist" style={styles.tabs}>
            {(
              [
                ['off', s.off],
                ['part', s.partDay],
                ['hours', s.otherHours],
              ] as const
            ).map(([key, label]) => (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected: page === key, disabled: busy }}
                aria-selected={page === key}
                disabled={busy}
                onPress={() => {
                  if (page !== key) openPage(key);
                }}
                style={[styles.tab, page === key && styles.tabOn]}
              >
                <Text style={[styles.tabText, page === key && { color: colors.onAccent }]}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
          <View
            role="group"
            accessibilityLabel={s.absence}
            aria-invalid={!!dateProblem}
            aria-describedby={dateProblem ? offErrorId : undefined}
            style={[styles.calendar, !!dateProblem && { borderColor: colors.danger }]}
          >
            <MonthCalendar
              month={shownMonth ?? monthStart(date)}
              from={picked ? date : null}
              to={picked ? last : null}
              min={props.today}
              locale={props.locale}
              t={t}
              disabled={busy}
              onMonth={setShownMonth}
              onPick={(day) => {
                setShownMonth(monthStart(day));
                setSpecialProblem(false);
                setOffProblem('');
                if (special) {
                  // A day that has its own hours shows them; the chosen ones follow to other days.
                  const own = specialInput(hours, day);
                  setSpecial({
                    date: day,
                    picked: true,
                    ...(special.text && !own ? { text: special.text } : {}),
                  });
                } else setForm(pickDate(form!, day));
              }}
            />
            {dateProblem ? <ErrorText nativeID={offErrorId}>! {dateProblem}</ErrorText> : null}
          </View>
          {page === 'part' ? (
            <Card>
              <HoursRow
                label={s.offHours}
                value={partDay}
                disabled={busy}
                error={offProblem && offField !== 'note' ? offProblem : undefined}
                onChange={({ start, end }) => {
                  setOffProblem('');
                  setForm({ ...form!, part: `${start}–${end}` });
                }}
                t={t}
              />
            </Card>
          ) : null}
          {page === 'hours' && special ? (
            <>
              <Card>
                <HoursRow
                  label={s.specialHours}
                  value={splitDay(specialText)}
                  breaks={splitDay(specialText)?.breaks}
                  disabled={busy}
                  error={specialProblem ? s.specialBad : undefined}
                  onChange={(times) => {
                    setSpecialProblem(false);
                    setSpecial({ ...special, text: withTimes(specialText, times) });
                  }}
                  onRemoveBreak={(index) => {
                    setSpecialProblem(false);
                    setSpecial({ ...special, text: removeBreak(specialText, index) });
                  }}
                  t={t}
                />
                <Text style={styles.small}>{s.specialHint}</Text>
              </Card>
              {addingBreak ? (
                <BreakForm
                  t={t}
                  disabled={busy}
                  onCancel={() => setAddingBreak(false)}
                  onAdd={(pause) => {
                    const text = addBreak(specialText, pause);
                    if (text === null) return dayTitle(special.date, props.locale);
                    setSpecial({ ...special, text });
                    setAddingBreak(false);
                    return null;
                  }}
                />
              ) : (
                <Button
                  kind="secondary"
                  disabled={busy}
                  label={s.breakAdd}
                  onPress={() => setAddingBreak(true)}
                />
              )}
            </>
          ) : (
            <FormField
              error={offField === 'note' && offProblem ? offProblem : undefined}
              editable={!busy}
              accessibilityLabel={s.note}
              placeholder={s.note}
              value={form?.note ?? ''}
              maxLength={200}
              onChangeText={(note) => {
                if (offField === 'note') setOffProblem('');
                setForm({ ...form!, note });
              }}
              style={styles.input}
            />
          )}
        </ScrollView>
        {covered && (
          <VisitsInTheWay
            t={t}
            count={covered.count}
            onBlock={() => {
              setCovered(null);
              void save(true);
            }}
            onBack={() => setCovered(null)}
          />
        )}
        {addingBreak ? null : (
          <View style={styles.footer}>
            <Button
              label={
                picked
                  ? fill(s.saveDates, { dates: dateRange(date, last, props.locale) })
                  : special
                    ? s.specialSave
                    : s.save
              }
              busy={busy}
              disabled={!picked}
              onPress={() => void (special ? saveSpecial() : save())}
            />
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <ScrollView
        key="schedule"
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
      >
        {title}
        {canEdit ? null : <Text style={styles.muted}>{salon.locationName}</Text>}
        {messages}

        {hours && week ? (
          <>
            <Text style={styles.section}>{s.week}</Text>
            {canEdit ? (
              <>
                <View style={styles.weekCard}>
                  {weekDisplay(hours, props.locale).map((d, i) => {
                    const text = week[d.weekday] ?? '';
                    return (
                      <HoursRow
                        key={d.weekday}
                        label={d.name}
                        divided={i > 0}
                        value={splitDay(text)}
                        breaks={splitDay(text)?.breaks}
                        disabled={busy}
                        error={badDay === d.weekday ? fill(s.badHours, { day: d.name }) : undefined}
                        onToggle={(on) => toggleDay(d.weekday, on)}
                        onChange={(times) => changeDay(d.weekday, withTimes(text, times))}
                        onRemoveBreak={(index) => changeDay(d.weekday, removeBreak(text, index))}
                        t={t}
                      />
                    );
                  })}
                </View>
                <Button
                  kind="secondary"
                  disabled={busy || !week[1]}
                  label={s.likeMonday}
                  onPress={copyMonday}
                />
                {addingBreak ? (
                  <BreakForm
                    days={weekDisplay(hours, props.locale).filter((d) => week[d.weekday])}
                    t={t}
                    disabled={busy}
                    onCancel={() => setAddingBreak(false)}
                    onAdd={(pause, weekdays) => {
                      const next = { ...week };
                      for (const { weekday, name } of weekDisplay(hours, props.locale)) {
                        if (!weekdays.includes(weekday)) continue;
                        const text = addBreak(next[weekday] ?? '', pause);
                        if (text === null) return name;
                        next[weekday] = text;
                      }
                      changeWeek(next);
                      setAddingBreak(false);
                      return null;
                    }}
                  />
                ) : (
                  <View style={styles.actions}>
                    <View style={{ flexGrow: 1, maxWidth: '100%' }}>
                      <Button
                        kind="secondary"
                        disabled={busy || !Object.values(week).some(Boolean)}
                        label={s.breakAdd}
                        onPress={() => setAddingBreak(true)}
                      />
                    </View>
                    {offs ? (
                      <View style={{ flexGrow: 2, maxWidth: '100%' }}>
                        <Button
                          kind="secondary"
                          disabled={busy}
                          label={s.absence}
                          onPress={() => openPage('off')}
                        />
                      </View>
                    ) : null}
                  </View>
                )}
              </>
            ) : (
              <>
                <Card>
                  {weekDisplay(hours, props.locale).map((d) => (
                    <View key={d.weekday} style={styles.dayRow}>
                      <Text style={styles.dayName}>{d.name}</Text>
                      <Text style={d.hours ? styles.value : styles.muted}>
                        {d.hours ?? s.dayOff}
                      </Text>
                    </View>
                  ))}
                </Card>
                <Text style={styles.small}>{s.readOnly}</Text>
              </>
            )}

            {hours.overrides.length > 0 ? <Text style={styles.section}>{s.special}</Text> : null}
            {hours.overrides.length > 0 ? (
              <Card>
                {specialDisplay(hours.overrides, props.locale).map(({ day: o, title }) => (
                  <View key={o.date} style={styles.specialRow}>
                    <View style={styles.dayRow}>
                      <Text style={styles.dayName}>{title}</Text>
                      <Text style={o.intervals.length ? styles.value : styles.muted}>
                        {o.intervals.length ? clockText(hoursInput(o.intervals)) : s.dayOff}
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
                              async (...confirmation) => {
                                try {
                                  await api.removeSpecialDay(
                                    salon.orgId,
                                    salon.locationId,
                                    staffId,
                                    o.date,
                                    ...confirmation,
                                  );
                                } catch (e) {
                                  if (
                                    !unconfirmedWrite(e) &&
                                    !(e instanceof ApiError && e.status === 404)
                                  )
                                    throw e;
                                  const latest = await hoursRead.reload();
                                  if (
                                    !latest ||
                                    latest.overrides.some((day) => day.date === o.date)
                                  )
                                    throw e;
                                }
                              },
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
          </>
        ) : null}
        {offs ? (
          <>
            {offs.length > 0 || !canEdit ? <Text style={styles.section}>{s.timeOff}</Text> : null}
            {offs.length === 0 && !canEdit ? (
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
                            // Days off added again after this are not a repeated request.
                            unanswered.current = null;
                            try {
                              await api.removeTimeOff(salon.orgId, salon.locationId, staffId, o.id);
                            } catch (e) {
                              const latest = await offRead.reload();
                              if (!latest || latest.some((off) => off.id === o.id)) throw e;
                            }
                          },
                          t.blocks.removed,
                          () => {
                            setOffs(
                              (current) => current && current.filter((off) => off.id !== o.id),
                            );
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
          </>
        ) : !hours && !loadError ? (
          <Text style={styles.muted}>{t.loading}</Text>
        ) : null}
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
      </ScrollView>
      {canEdit && weekChanged && !addingBreak ? (
        <SaveBar label={s.saveWeek} busy={busy} onSave={saveWeek} />
      ) : null}
      {check.sheet}
    </View>
  );
}

const styles = themedStyles(() => ({
  page: { flex: 1 },
  footer: { padding: 12, backgroundColor: colors.card },
  weekCard: {
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.card,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 4,
    borderRadius: 14,
    backgroundColor: colors.soft,
  },
  tab: {
    flexGrow: 1,
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  tabOn: { backgroundColor: colors.accent },
  tabText: { fontSize: 15, fontWeight: '600', textAlign: 'center', color: colors.ink },
  calendar: {
    padding: 8,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.card,
  },
  screen: { padding: 16, gap: 12 },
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
  specialRow: { paddingVertical: 2 },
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
}));
