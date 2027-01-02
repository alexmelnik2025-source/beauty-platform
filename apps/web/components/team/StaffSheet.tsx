'use client';
import { StaffCalendarLink } from './StaffCalendarLink';
import { PortfolioEditor } from '@/components/ProfileImages';

import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { can } from '@/lib/access';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { saveHours, type HoursQuestion } from '../../../shared/hoursWarning';
import { hoursWarningWords } from '../../../shared/hoursWarningWords';
import { formatMoment, todayIn, toLocal } from '@/lib/time';
import { useSubmitLock } from '@/lib/submit-lock';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { PHOTO_ACCEPT, shrinkPhoto, STAFF_PHOTO_SIDE } from '@/lib/photos';
import type { Invitation, Staff, TimeOff as TimeOffEntry } from '@/lib/types';
import { LanguagePicker, SPOKEN, type Spoken } from '../Languages';
import { useSession, useSalonTag, useClock } from '../Session';
import { SpecialtyPicker, type Specialty } from '../Specialties';
import { ErrorBox, FieldError, initials, Sheet, Spinner } from '../ui';
import { weekDays } from '@/lib/us';
import { formatPhone } from '@/lib/phone';

export type StaffRow = Staff;

interface Interval {
  start: string;
  end: string;
}

type TimeOff = TimeOffEntry;

interface DayHours {
  weekday: number;
  intervals: Interval[];
}

interface WorkingHours {
  weekly: DayHours[];
  overrides: SpecialDay[];
}

/** Task 336: a date with its own hours instead of the weekly ones (location-local). */
interface SpecialDay {
  date: string;
  intervals: Interval[];
}

/** The server returns intervals by start; the form keeps the order in which they were typed. */
function sameIntervals(a: Interval[], b: Interval[]): boolean {
  const key = (list: Interval[]) =>
    list
      .map((i) => `${i.start}-${i.end}`)
      .sort()
      .join();
  return key(a) === key(b);
}

function sameWeek(a: DayHours[], b: DayHours[]): boolean {
  const day = (days: DayHours[], weekday: number) =>
    days.find((d) => d.weekday === weekday)?.intervals ?? [];
  return [1, 2, 3, 4, 5, 6, 7].every((n) => sameIntervals(day(a, n), day(b, n)));
}

const isConflict = (err: unknown) => err instanceof ApiError && err.code === 'VERSION_CONFLICT';
/** No answer or a server failure: the hours may have been saved all the same. */
const isUnconfirmed = (err: unknown) =>
  !(err instanceof ApiError) || err.status === 0 || err.status >= 500;

/**
 * One specialist: profile, services, weekly hours, special days (task 336) and time off.
 * `memberEmail` is the email of the account linked to this profile, if any.
 */
export function StaffSheet({
  base,
  staff,
  services,
  memberEmail,
  pendingInvitation,
  canLinkSelf,
  onInvite,
  onClose,
  onSaved,
  onImmediateChange,
}: {
  base: string;
  staff: StaffRow | null;
  services: { id: string; name: string; active: boolean }[];
  memberEmail: string | null;
  /** An invitation for this profile that has not been accepted yet. */
  pendingInvitation: Invitation | null;
  canLinkSelf: boolean;
  /** Owners and managers invite people; without it the account part is not shown. */
  onInvite?: (staff: StaffRow) => void;
  onClose: () => void;
  onSaved: () => void;
  /** The photo and account link are saved independently of the form; the list behind refreshes. */
  onImmediateChange: () => void;
}) {
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const clock = useClock();
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (['profile-hours', 'profile-portfolio', 'profile-portraits'].includes(target)) {
      document.getElementById(target)?.scrollIntoView({ block: 'center' });
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      );
    }
  }, []);
  const session = useSession();
  const { location, role, me } = session;
  // The server counts visits only for those who may see them (or for the person's own profile).
  const mayCheckVisits = can(session, 'viewAllAppointments') || staff?.userId === me.user.id;
  const [profile, setProfile] = useState({
    displayName: staff?.displayName ?? '',
    bio: staff?.bio ?? '',
    // QA 30.11 (B14): a new specialist speaks the salon's language until the owner says otherwise.
    languages: staff?.languages ?? SPOKEN.filter((l: Spoken) => l === location.defaultLocale),
    specialties: staff?.specialties ?? ([] as Specialty[]),
    customSpecialty: staff?.customSpecialty ?? '',
    active: staff?.active ?? true,
    serviceIds: staff?.serviceIds ?? services.filter((s) => s.active).map((s) => s.id),
  });
  const [week, setWeek] = useState<Interval[][] | null>(staff ? null : defaultWeek());
  const profileVersion = useRef(staff?.version);
  const originalWeek = useRef<DayHours[]>([]);
  const originalSpecial = useRef<Interval[]>([]);
  // Hours sent without an answer. If the server has them, they are the new starting point.
  const unconfirmedWeek = useRef<DayHours[] | null>(null);
  const unconfirmedSpecial = useRef<{ date: string; intervals: Interval[] } | null>(null);
  const absenceLock = useSubmitLock();
  // Weekly and special hours share one confirmation dialog and submit lock.
  const [question, setQuestion] = useState<HoursQuestion | null>(null);
  const [affectedCount, setAffectedCount] = useState<number | null>(null);
  const scheduleError = (err: unknown) =>
    isConflict(err) ? t.team.hoursChanged : errorText(t, err);
  const weekEdited = useRef(false);
  const [timeOff, setTimeOff] = useState<TimeOff[]>([]);
  const [absence, setAbsence] = useState({ start: '', end: '', note: '' });
  const [specials, setSpecials] = useState<SpecialDay[]>([]);
  const [special, setSpecial] = useState({ date: '', start: '10:00', end: '14:00' });
  const [specialNote, setSpecialNote] = useState('');
  const [error, setError] = useState('');
  /**
   * Task 814 (owner's rule: errors where the action is): a refused "Zapisz" is said under that
   * button at the bottom of the sheet, a refused photo change under the photo — not at the top.
   */
  const [saveError, setSaveError] = useState('');
  const [linked, setLinked] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [photoError, setPhotoError] = useState('');
  /**
   * Task 660 (owner's rule: errors at the field): a name of only spaces is pointed out under
   * "Imię"; a special day or an absence whose "Do" is not after "Od" — under its "Do"; and the
   * server's answer about a special day or an absence stays in that section instead of the top
   * of the long sheet. Editing the field takes the error away.
   */
  const [nameProblem, setNameProblem] = useState(false);
  /**
   * Task 660 / 691 (owner's rule: errors at the field): what is wrong with a special day or an
   * absence, said under that field — an empty field, a past date, "Do" not after "Od".
   */
  const [specialProblems, setSpecialProblems] = useState<DayProblems>({});
  const [absenceProblems, setAbsenceProblems] = useState<DayProblems>({});
  /**
   * Task 823 (owner's rule: errors where the action is): a refused "Zapisz dzień specjalny" /
   * "Dodaj nieobecność" is said under that button; a refused "Usuń" under the row it removes
   * (`key` — the date or the absence id), not in a box above the add form.
   */
  const [specialError, setSpecialError] = useState<RowError | null>(null);
  const [absenceError, setAbsenceError] = useState<RowError | null>(null);
  /** A changed "Od" takes its own error away, and the "Do not after Od" one under "Do". */
  const fixStart = (problems: DayProblems): DayProblems => ({
    ...problems,
    start: undefined,
    end: problems.end === t.team.specialBadTime ? undefined : problems.end,
  });
  /**
   * Task 698 (owner's rule: errors at the field): an empty hour or an interval whose end is not
   * after its start, by "<weekday>.<interval>" — said under that interval instead of the
   * browser's bubble or the server's line at the top of the sheet. Changing the day clears it.
   */
  const [hoursProblems, setHoursProblems] = useState<
    Record<string, { field: 'start' | 'end'; text: string }>
  >({});
  const [message, setMessage] = useState('');
  const { busy, lock, unlock } = useSubmitLock();
  // One key per form: a repeated or retried "add" never creates a second specialist (T4).
  const [key] = useState(newIdempotencyKey);
  const absenceRetry = useRef<{ request: string; key: string } | null>(null);
  const [photoUrl, setPhotoUrl] = useState(staff?.photoUrl ?? null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);

  const loadSchedule = useCallback(async () => {
    if (!staff) return;
    const [hours, off] = await Promise.all([
      api<WorkingHours>(`${base}/staff/${staff.id}/working-hours`),
      api<TimeOff[]>(`${base}/staff/${staff.id}/time-off`),
    ]);
    // Refreshing overrides or time off must not replace unsaved weekly edits.
    if (!weekEdited.current) {
      originalWeek.current = hours.weekly;
      setWeek(
        Array.from(
          { length: 7 },
          (_, i) => hours.weekly.find((d) => d.weekday === i + 1)?.intervals ?? [],
        ),
      );
    }
    setSpecials(hours.overrides);
    setTimeOff(off);
  }, [base, staff]);

  useEffect(() => {
    void loadSchedule().catch((err) => setError(errorText(t, err)));
  }, [loadSchedule, t]);

  async function linkMe() {
    if (!staff || !canLinkSelf || !lock()) return;
    setLinkError('');
    try {
      const result = await api<Staff>(`${base}/staff/${staff.id}/link-me`, { method: 'PUT' });
      if (result?.id !== staff.id || result.userId !== me.user.id)
        throw new Error('Invalid staff link');
      // Keep unsaved form edits. Never skip over a concurrent profile edit.
      if (result.version === staff.version + 1) profileVersion.current = result.version;
      setLinked(true);
      onImmediateChange();
    } catch (err) {
      setLinkError(
        err instanceof ApiError && err.code === 'STAFF_ALREADY_LINKED'
          ? t.team.linkConflict
          : errorText(t, err),
      );
    } finally {
      unlock();
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!week) return;
    if (!profile.displayName.trim()) {
      setNameProblem(true);
      return;
    }
    const found: typeof hoursProblems = {};
    week.forEach((intervals, day) =>
      intervals.forEach((interval, i) => {
        if (!interval.start)
          found[`${day}.${i}`] = { field: 'start', text: t.onboarding.fieldRequired };
        else if (!interval.end)
          found[`${day}.${i}`] = { field: 'end', text: t.onboarding.fieldRequired };
        else if (interval.end <= interval.start) {
          found[`${day}.${i}`] = { field: 'end', text: t.team.specialBadTime };
        } else if (
          intervals
            .slice(0, i)
            .some(
              (other) =>
                other.start &&
                other.start < other.end &&
                interval.start < other.end &&
                other.start < interval.end,
            )
        ) {
          found[`${day}.${i}`] = { field: 'start', text: t.team.hoursOverlap };
        }
      }),
    );
    setHoursProblems(found);
    const first = Object.keys(found)[0];
    if (first) {
      document.getElementById(`hours-${first.replace('.', '-')}-${found[first]!.field}`)?.focus();
      return;
    }
    if (!lock()) return;
    setError('');
    setSaveError('');
    setMessage('');
    const days = week
      .map((intervals, i) => ({ weekday: i + 1, intervals }))
      .filter((d) => d.intervals.length > 0);
    let hoursSent = false;
    try {
      let id = staff?.id;
      if (staff) {
        const saved = await api<Staff>(`${base}/staff/${staff.id}`, {
          method: 'PATCH',
          body: {
            version: profileVersion.current,
            displayName: profile.displayName,
            bio: profile.bio || null,
            languages: profile.languages,
            specialties: profile.specialties,
            customSpecialty: profile.customSpecialty.trim() || null,
            active: profile.active,
          },
        });
        profileVersion.current = saved.version;
        await api(`${base}/staff/${staff.id}/services`, {
          method: 'PUT',
          body: { serviceIds: profile.serviceIds },
        });
      } else {
        const created = await api<{ id: string }>(`${base}/staff`, {
          method: 'POST',
          idempotencyKey: key,
          body: {
            displayName: profile.displayName,
            ...(profile.bio ? { bio: profile.bio } : {}),
            languages: profile.languages,
            specialties: profile.specialties,
            ...(profile.customSpecialty.trim()
              ? { customSpecialty: profile.customSpecialty.trim() }
              : {}),
            serviceIds: profile.serviceIds,
          },
        });
        id = created.id;
      }
      const hoursPath = `${base}/staff/${id}/working-hours`;
      if (staff && unconfirmedWeek.current) {
        const { weekly } = await api<WorkingHours>(hoursPath);
        if (sameWeek(weekly, unconfirmedWeek.current)) originalWeek.current = weekly;
        unconfirmedWeek.current = null;
      }
      hoursSent = true;
      const expectedHours = staff ? originalWeek.current : undefined;
      const saved = await saveHours(
        (confirmHours?: string) =>
          api<void>(hoursPath, {
            method: 'PUT',
            body: { expectedHours, days, confirmHours },
          }),
        setQuestion,
      );
      if (saved) onSaved();
      else unlock();
    } catch (err) {
      if (staff && hoursSent) {
        if (isUnconfirmed(err)) unconfirmedWeek.current = days;
        else if (isConflict(err)) {
          // Warned about the other change, the person may save the typed hours again.
          // If this read fails, the next attempt is refused and read again.
          await api<WorkingHours>(`${base}/staff/${staff.id}/working-hours`).then(
            ({ weekly }) => {
              originalWeek.current = weekly;
            },
            () => undefined,
          );
        }
      }
      setSaveError(scheduleError(err));
      unlock();
    }
  }

  async function addAbsence(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!staff) return;
    setAbsenceError(null);
    const found: DayProblems = {};
    if (!absence.start) found.start = t.onboarding.fieldRequired;
    if (!absence.end) found.end = t.onboarding.fieldRequired;
    else if (absence.start && absence.end <= absence.start) found.end = t.team.specialBadTime;
    if (showProblems(found, setAbsenceProblems, e) || !absenceLock.lock()) return;
    setAffectedCount(null);
    const body = {
      ...(mayCheckVisits && affectedCount === null ? { checkAppointments: true } : {}),
      start: absence.start,
      end: absence.end,
      ...(absence.note ? { note: absence.note } : {}),
    };
    const request = JSON.stringify(body);
    // Sent again as it was after a lost answer: the same key, so it is never added twice.
    if (absenceRetry.current?.request !== request)
      absenceRetry.current = { request, key: newIdempotencyKey() };
    try {
      await api(`${base}/staff/${staff.id}/time-off`, {
        method: 'POST',
        body,
        idempotencyKey: absenceRetry.current.key,
      });
      absenceRetry.current = null;
      setAbsence({ start: '', end: '', note: '' });
      await loadSchedule();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'APPOINTMENTS_IN_THE_WAY') {
        const count = err.affectedCount;
        if (count && Number.isSafeInteger(count) && count > 0) {
          setAffectedCount(count);
          return;
        }
      }
      setAbsenceError({ key: ADD, text: errorText(t, err) });
    } finally {
      absenceLock.unlock();
    }
  }

  /** Task 336: special hours for one date (`PUT …/working-hours/overrides/:date`). */
  async function addSpecial(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!staff) return;
    setSpecialError(null);
    setSpecialNote('');
    const found: DayProblems = {};
    if (!special.date) found.date = t.onboarding.fieldRequired;
    else if (special.date < todayIn(location.timezone)) found.date = t.errors.IN_THE_PAST;
    if (!special.start) found.start = t.onboarding.fieldRequired;
    if (!special.end) found.end = t.onboarding.fieldRequired;
    else if (special.start && special.end <= special.start) found.end = t.team.specialBadTime;
    if (showProblems(found, setSpecialProblems, e) || !lock()) return;
    const { date } = special;
    const intervals = [{ start: special.start, end: special.end }];
    const hoursPath = `${base}/staff/${staff.id}/working-hours`;
    const readSpecials = async () => {
      const { overrides } = await api<WorkingHours>(hoursPath);
      setSpecials(overrides);
      return overrides.find((d) => d.date === date)?.intervals ?? [];
    };
    let sent = false;
    try {
      const unconfirmed = unconfirmedSpecial.current;
      if (unconfirmed?.date === date) {
        const saved = await readSpecials();
        if (sameIntervals(saved, unconfirmed.intervals)) originalSpecial.current = saved;
        unconfirmedSpecial.current = null;
      }
      sent = true;
      const expectedHours = originalSpecial.current;
      if (
        !(await saveHours(
          (confirmHours?: string) =>
            api<void>(`${hoursPath}/overrides/${date}`, {
              method: 'PUT',
              body: { expectedHours, intervals, confirmHours },
            }),
          setQuestion,
        ))
      )
        return;
      setSpecial({ date: '', start: '10:00', end: '14:00' });
      setSpecialNote(t.team.specialSaved);
      await loadSchedule();
    } catch (err) {
      if (sent && isUnconfirmed(err)) unconfirmedSpecial.current = { date, intervals };
      else if (sent && isConflict(err)) {
        // The other hours appear in the list above; the typed ones stay for another attempt.
        await readSpecials().then(
          (saved) => {
            originalSpecial.current = saved;
          },
          () => undefined,
        );
      }
      setSpecialError({ key: ADD, text: scheduleError(err) });
    } finally {
      unlock();
    }
  }

  /** Task 336: the date gets the usual weekly hours back. */
  async function removeSpecial(date: string) {
    if (!staff || !lock()) return;
    setSpecialError(null);
    setSpecialNote('');
    try {
      if (
        !(await saveHours(
          (confirmHours?: string) =>
            api<void>(`${base}/staff/${staff.id}/working-hours/overrides/${date}`, {
              method: 'DELETE',
              query: { confirmHours },
            }),
          setQuestion,
        ))
      )
        return;
      setSpecialNote(t.team.specialRemoved);
      await loadSchedule();
    } catch (err) {
      setSpecialError({ key: date, text: errorText(t, err) });
    } finally {
      unlock();
    }
  }

  async function removeAbsence(id: string) {
    if (!staff) return;
    setAbsenceError(null);
    absenceRetry.current = null;
    try {
      await api(`${base}/staff/${staff.id}/time-off/${id}`, { method: 'DELETE' });
      await loadSchedule();
    } catch (err) {
      setAbsenceError({ key: id, text: errorText(t, err) });
    }
  }

  async function setPhoto(file: File | undefined) {
    if (!staff || !file) return;
    setPhotoBusy(true);
    setPhotoError('');
    try {
      const blob = await shrinkPhoto(file, STAFF_PHOTO_SIDE);
      const saved = await api<{ url: string }>(`${base}/staff/${staff.id}/photo`, {
        method: 'PUT',
        file: blob,
      });
      setPhotoUrl(saved.url);
      onImmediateChange();
    } catch (err) {
      setPhotoError(errorText(t, err));
    } finally {
      setPhotoBusy(false);
      if (photoInput.current) photoInput.current.value = '';
    }
  }

  async function removePhoto() {
    if (!staff) return;
    setPhotoError('');
    try {
      await api(`${base}/staff/${staff.id}/photo`, { method: 'DELETE' });
      setPhotoUrl(null);
      onImmediateChange();
    } catch (err) {
      setPhotoError(errorText(t, err));
    }
  }

  const setDay = (day: number, intervals: Interval[]) => {
    weekEdited.current = true;
    setWeek((w) => w && w.map((d, i) => (i === day ? intervals : d)));
    // Task 698: the day's intervals changed (or moved up) — their errors go away.
    if (Object.keys(hoursProblems).some((key) => key.startsWith(`${day}.`))) {
      setHoursProblems((all) =>
        Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith(`${day}.`))),
      );
    }
  };
  /** Task 698: the id and aria props of one hour of an interval, tied to its error. */
  const hourProps = (day: number, i: number, field: 'start' | 'end') => {
    const bad = hoursProblems[`${day}.${i}`]?.field === field;
    return {
      id: `hours-${day}-${i}-${field}`,
      'aria-invalid': bad || undefined,
      'aria-describedby': bad ? `hours-${day}-${i}-error` : undefined,
    };
  };

  const when = (local: string) =>
    formatMoment(`${local}:00Z`, 'UTC', tag, { day: 'numeric', month: 'short' });
  /** Task 336: "środa, 24 grudnia" for a YYYY-MM-DD date. */
  const dayName = (date: string) =>
    new Intl.DateTimeFormat(tag, {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date(`${date}T12:00:00Z`));

  if (question) {
    const words =
      hoursWarningWords[locale === 'pl' || locale === 'ru' || locale === 'uk' ? locale : 'en'];
    const visits = question.visits;
    const back = () => question.answer(false);
    return (
      <Sheet
        key="hours-warning"
        title={visits ? words.title + ' (' + visits.length + ')' : words.title}
        onClose={back}
      >
        <div className="form">
          {visits?.map(({ id, startAt, endAt }) => {
            const start = toLocal(startAt, location.timezone);
            const label =
              start.date + ' · ' + start.time + '–' + toLocal(endAt, location.timezone).time;
            return (
              <a
                key={id}
                className="btn btn--quiet"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={words.open + ', ' + label}
                href={`/${locale}/app/calendar?date=${start.date}&visit=${encodeURIComponent(id)}`}
              >
                {label}
              </a>
            );
          })}
          <button type="button" className="btn btn--primary" onClick={() => question.answer(true)}>
            {words.save}
          </button>
          <button type="button" className="btn btn--quiet" onClick={back}>
            {t.common.cancel}
          </button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={staff ? staff.displayName : t.team.addStaff} onClose={onClose}>
      <form
        noValidate
        className="form"
        onSubmit={save}
        // Task 814: editing anything in the form takes the refused-save line away.
        onChange={() => setSaveError('')}
      >
        <ErrorBox>{error}</ErrorBox>
        {message ? <p className="note">{message}</p> : null}
        {staff ? (
          <div className="staff-photo" id="profile-portraits">
            <span className="avatar avatar--large">
              {photoUrl ? (
                <img src={photoUrl} alt={t.photos.staffAlt.replace('{name}', staff.displayName)} />
              ) : (
                <span aria-hidden="true">{initials(staff.displayName)}</span>
              )}
            </span>
            <label className={`btn btn--quiet btn--small${photoBusy ? ' is-disabled' : ''}`}>
              {photoBusy ? t.photos.uploading : photoUrl ? t.photos.change : t.photos.staffAdd}
              <input
                ref={photoInput}
                type="file"
                accept={PHOTO_ACCEPT}
                className="visually-hidden"
                disabled={photoBusy}
                aria-label={t.photos.staffAdd}
                aria-describedby={photoError ? 'staff-photo-error' : undefined}
                onChange={(e) => void setPhoto(e.target.files?.[0])}
              />
            </label>
            {photoUrl ? (
              <button type="button" className="link-btn small" onClick={() => void removePhoto()}>
                {t.photos.staffRemove}
              </button>
            ) : null}
          </div>
        ) : null}
        {staff ? <FieldError id="staff-photo-error" text={photoError} /> : null}
        <label className="field">
          <span>{t.team.displayName}</span>
          <input
            required
            maxLength={80}
            value={profile.displayName}
            aria-invalid={nameProblem || undefined}
            aria-describedby={nameProblem ? 'staff-name-error' : undefined}
            onChange={(e) => {
              setProfile({ ...profile, displayName: e.target.value });
              setNameProblem(false);
            }}
          />
          <FieldError
            id="staff-name-error"
            text={nameProblem ? t.onboarding.fieldRequired : undefined}
          />
        </label>
        <SpecialtyPicker
          value={profile.specialties}
          custom={profile.customSpecialty}
          onChange={(specialties) => setProfile({ ...profile, specialties })}
          onCustomChange={(customSpecialty) => setProfile({ ...profile, customSpecialty })}
        />
        <label className="field">
          <span>
            {t.team.bio} ({t.common.optional})
          </span>
          <textarea
            maxLength={500}
            value={profile.bio}
            onChange={(e) => setProfile({ ...profile, bio: e.target.value })}
          />
        </label>
        <LanguagePicker
          title={t.languages.staffTitle}
          hint={t.languages.staffHint}
          value={profile.languages}
          onChange={(languages) => setProfile({ ...profile, languages })}
        />
        {staff ? (
          <div>
            <label className="check">
              <input
                type="checkbox"
                aria-describedby="staff-active-hint"
                checked={profile.active}
                onChange={(e) => setProfile({ ...profile, active: e.target.checked })}
              />
              <span>{t.team.active}</span>
            </label>
            <div id="staff-active-hint" className="muted small">
              {t.team.activeAccessHint}
            </div>
          </div>
        ) : null}

        <fieldset className="section" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend>
            <h3>{t.team.services}</h3>
          </legend>
          {services.map((s) => (
            <label key={s.id} className="check">
              <input
                type="checkbox"
                checked={profile.serviceIds.includes(s.id)}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    serviceIds: e.target.checked
                      ? [...profile.serviceIds, s.id]
                      : profile.serviceIds.filter((id) => id !== s.id),
                  })
                }
              />
              <span>{s.name}</span>
            </label>
          ))}
        </fieldset>

        <section className="section">
          <h3 id="profile-hours">{t.team.hours}</h3>
          {week === null ? (
            error ? null : (
              <Spinner />
            )
          ) : (
            <div>
              {weekDays(location.timezone).map((weekday) => {
                const day = weekday - 1;
                const name = t.weekdays[day]!;
                return (
                  <div key={name} className="day-row">
                    <span>{name}</span>
                    <div className="intervals">
                      {week[day]!.length === 0 ? (
                        <span className="muted small">{t.team.dayOff}</span>
                      ) : null}
                      {week[day]!.map((interval, i) => (
                        <Fragment key={i}>
                          <div className="interval">
                            <input
                              type="time"
                              step={300}
                              required
                              {...hourProps(day, i, 'start')}
                              aria-label={`${name} ${t.team.start}`}
                              value={interval.start}
                              onChange={(e) =>
                                setDay(
                                  day,
                                  week[day]!.map((x, j) =>
                                    j === i ? { ...x, start: e.target.value } : x,
                                  ),
                                )
                              }
                            />
                            –
                            <input
                              type="time"
                              step={300}
                              required
                              {...hourProps(day, i, 'end')}
                              aria-label={`${name} ${t.team.end}`}
                              value={interval.end}
                              onChange={(e) =>
                                setDay(
                                  day,
                                  week[day]!.map((x, j) =>
                                    j === i ? { ...x, end: e.target.value } : x,
                                  ),
                                )
                              }
                            />
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={t.team.removeInterval}
                              onClick={() =>
                                setDay(
                                  day,
                                  week[day]!.filter((_, j) => j !== i),
                                )
                              }
                            >
                              ✕
                            </button>
                          </div>
                          <FieldError
                            id={`hours-${day}-${i}-error`}
                            text={hoursProblems[`${day}.${i}`]?.text}
                          />
                        </Fragment>
                      ))}
                      <button
                        type="button"
                        className="link-btn small"
                        style={{ justifySelf: 'start' }}
                        onClick={() =>
                          setDay(day, [
                            ...week[day]!,
                            week[day]!.length
                              ? { start: '14:00', end: '18:00' }
                              : { start: '09:00', end: '17:00' },
                          ])
                        }
                      >
                        {t.team.addInterval}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <button
          className="btn btn--block"
          disabled={busy || week === null}
          aria-describedby={saveError ? 'staff-save-error' : undefined}
        >
          {t.common.save}
        </button>
        <FieldError id="staff-save-error" text={saveError} />
      </form>

      {staff ? (
        <section className="section" aria-labelledby="special-days">
          <h3 id="special-days">{t.team.special}</h3>
          <p className="small muted">{t.team.specialHint}</p>
          {specials.length === 0 ? <p className="small muted">{t.team.specialNone}</p> : null}
          <ul className="history">
            {specials.map((d) => (
              <li
                key={d.date}
                className={specialError?.key === d.date ? 'history__row--error' : undefined}
              >
                <span>
                  {dayName(d.date)} ·{' '}
                  {d.intervals.length
                    ? d.intervals.map((i) => `${clock(i.start)}–${clock(i.end)}`).join(', ')
                    : t.team.dayOff}
                </span>
                <button
                  type="button"
                  className="link-btn small"
                  disabled={busy}
                  aria-label={`${t.actions.delete}: ${dayName(d.date)}`}
                  aria-describedby={
                    specialError?.key === d.date ? `special-remove-error-${d.date}` : undefined
                  }
                  onClick={() => void removeSpecial(d.date)}
                >
                  {t.actions.delete}
                </button>
                {specialError?.key === d.date ? (
                  <FieldError id={`special-remove-error-${d.date}`} text={specialError.text} />
                ) : null}
              </li>
            ))}
          </ul>
          {specialNote ? (
            <p className="note" role="status">
              {specialNote}
            </p>
          ) : null}
          <form noValidate className="form" onSubmit={(e) => void addSpecial(e)}>
            <div className="row">
              <label className="field">
                <span>{t.team.specialDate}</span>
                <input
                  type="date"
                  required
                  min={todayIn(location.timezone)}
                  name="date"
                  disabled={busy || week === null}
                  value={special.date}
                  {...invalid(specialProblems, 'date', 'special')}
                  onChange={(e) => {
                    originalSpecial.current =
                      specials.find((d) => d.date === e.target.value)?.intervals ?? [];
                    setSpecial({ ...special, date: e.target.value });
                    setSpecialError(null);
                    setSpecialProblems({ ...specialProblems, date: undefined });
                  }}
                />
                <FieldError id="special-date-error" text={specialProblems.date} />
              </label>
              <label className="field">
                <span>{t.team.start}</span>
                <input
                  type="time"
                  step={300}
                  required
                  name="start"
                  disabled={busy || week === null}
                  value={special.start}
                  {...invalid(specialProblems, 'start', 'special')}
                  onChange={(e) => {
                    setSpecial({ ...special, start: e.target.value });
                    setSpecialError(null);
                    setSpecialProblems(fixStart(specialProblems));
                  }}
                />
                <FieldError id="special-start-error" text={specialProblems.start} />
              </label>
              <label className="field">
                <span>{t.team.end}</span>
                <input
                  type="time"
                  step={300}
                  required
                  name="end"
                  disabled={busy || week === null}
                  value={special.end}
                  {...invalid(specialProblems, 'end', 'special')}
                  onChange={(e) => {
                    setSpecial({ ...special, end: e.target.value });
                    setSpecialError(null);
                    setSpecialProblems({ ...specialProblems, end: undefined });
                  }}
                />
                <FieldError id="special-end-error" text={specialProblems.end} />
              </label>
            </div>
            <button
              className="btn btn--quiet"
              disabled={busy || week === null}
              aria-describedby={specialError?.key === ADD ? 'special-add-error' : undefined}
            >
              {t.team.specialSave}
            </button>
            <FieldError
              id="special-add-error"
              text={specialError?.key === ADD ? specialError.text : ''}
            />
          </form>
        </section>
      ) : null}

      {staff ? (
        <section className="section" aria-labelledby="staff-time-off">
          <h3 id="staff-time-off">{t.team.timeOff}</h3>
          {timeOff.length === 0 ? <p className="small muted">{t.team.noTimeOff}</p> : null}
          <ul className="history">
            {timeOff.map((o) => (
              <li
                key={o.id}
                className={absenceError?.key === o.id ? 'history__row--error' : undefined}
              >
                <span>
                  {when(o.start)} – {when(o.end)}
                  {o.note ? <span className="muted"> · {o.note}</span> : null}
                </span>
                <button
                  type="button"
                  className="link-btn small"
                  aria-describedby={
                    absenceError?.key === o.id ? `absence-remove-error-${o.id}` : undefined
                  }
                  onClick={() => void removeAbsence(o.id)}
                >
                  {t.actions.delete}
                </button>
                {absenceError?.key === o.id ? (
                  <FieldError id={`absence-remove-error-${o.id}`} text={absenceError.text} />
                ) : null}
              </li>
            ))}
          </ul>
          <form noValidate className="form" onSubmit={(e) => void addAbsence(e)}>
            <div className="row">
              <label className="field">
                <span>{t.team.start}</span>
                <input
                  type="datetime-local"
                  step={300}
                  required
                  name="start"
                  disabled={absenceLock.busy || week === null}
                  value={absence.start}
                  {...invalid(absenceProblems, 'start', 'absence')}
                  onChange={(e) => {
                    setAffectedCount(null);
                    setAbsence({ ...absence, start: e.target.value });
                    setAbsenceProblems(fixStart(absenceProblems));
                    setAbsenceError(null);
                  }}
                />
                <FieldError id="absence-start-error" text={absenceProblems.start} />
              </label>
              <label className="field">
                <span>{t.team.end}</span>
                <input
                  type="datetime-local"
                  step={300}
                  required
                  name="end"
                  disabled={absenceLock.busy || week === null}
                  value={absence.end}
                  {...invalid(absenceProblems, 'end', 'absence')}
                  onChange={(e) => {
                    setAffectedCount(null);
                    setAbsence({ ...absence, end: e.target.value });
                    setAbsenceProblems({ ...absenceProblems, end: undefined });
                    setAbsenceError(null);
                  }}
                />
                <FieldError id="absence-end-error" text={absenceProblems.end} />
              </label>
            </div>
            <label className="field">
              <span>
                {t.team.note} ({t.common.optional})
              </span>
              <input
                maxLength={200}
                disabled={absenceLock.busy || week === null}
                value={absence.note}
                onChange={(e) => {
                  setAffectedCount(null);
                  setAbsence({ ...absence, note: e.target.value });
                  setAbsenceError(null);
                }}
              />
            </label>
            {affectedCount !== null ? (
              <p role="alert" className="note">
                {fill(t.team.absenceVisits, { count: String(affectedCount) })}
              </p>
            ) : null}
            <button
              className="btn btn--quiet"
              disabled={absenceLock.busy || week === null}
              aria-describedby={absenceError?.key === ADD ? 'absence-add-error' : undefined}
            >
              {affectedCount !== null ? t.clients.addAnyway : t.team.addTimeOff}
            </button>
            <FieldError
              id="absence-add-error"
              text={absenceError?.key === ADD ? absenceError.text : ''}
            />
          </form>
        </section>
      ) : null}

      {staff && (role === 'owner' || role === 'manager') && (
        <StaffCalendarLink key={staff.id} path={`${base}/staff/${staff.id}/calendar-link`} />
      )}
      {staff && (role !== 'staff' || me.user.id === staff.userId) && (
        <PortfolioEditor
          staffId={staff.id}
          base={base}
          services={services.filter((s) => staff.serviceIds.includes(s.id))}
        />
      )}
      {staff && onInvite ? (
        <section className="section">
          <h3>{t.team.account}</h3>
          {linked ? (
            <p className="small" role="status">
              {fill(t.team.linked, { email: me.user.email })}
            </p>
          ) : staff.userId ? (
            <p className="small">
              {memberEmail ? t.team.linked.replace('{email}', memberEmail) : '✓'}
            </p>
          ) : pendingInvitation ? (
            <>
              <p className="small" role="status">
                {fill(t.team.invitePending, { email: pendingInvitation.email })}
                {pendingInvitation.phone ? ` · ${formatPhone(pendingInvitation.phone)}` : ''}
              </p>
              <button type="button" className="btn btn--quiet" onClick={() => onInvite(staff)}>
                {t.team.inviteAgain}
              </button>
            </>
          ) : (
            <>
              <p className="small muted">{t.team.notLinked}</p>
              {canLinkSelf && (
                <button
                  type="button"
                  className="btn btn--quiet"
                  disabled={busy}
                  onClick={linkMe}
                  aria-describedby={linkError ? 'staff-link-error' : undefined}
                >
                  {t.team.linkMe}
                </button>
              )}
              <FieldError id="staff-link-error" text={linkError} />
              <button
                type="button"
                className="btn btn--quiet"
                disabled={busy}
                onClick={() => onInvite(staff)}
              >
                {t.team.invite}
              </button>
            </>
          )}
        </section>
      ) : null}
    </Sheet>
  );
}

function defaultWeek(): Interval[][] {
  return Array.from({ length: 7 }, (_, i) => (i < 5 ? [{ start: '09:00', end: '18:00' }] : []));
}

type DayField = 'date' | 'start' | 'end';
/** Task 823: a refused action — `ADD` for the add form, else the date / absence id removed. */
type RowError = { key: string; text: string };
const ADD = 'add';
type DayProblems = Partial<Record<DayField, string>>;
const DAY_ORDER: DayField[] = ['date', 'start', 'end'];

/** Task 691: the texts under the fields; the cursor to the first. True when something is wrong. */
function showProblems(
  found: DayProblems,
  set: (found: DayProblems) => void,
  e: FormEvent<HTMLFormElement>,
): boolean {
  set(found);
  const first = DAY_ORDER.find((field) => found[field]);
  if (!first) return false;
  e.currentTarget.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
  return true;
}

function invalid(problems: DayProblems, field: DayField, form: 'special' | 'absence') {
  return {
    'aria-invalid': problems[field] ? true : undefined,
    'aria-describedby': problems[field] ? `${form}-${field}-error` : undefined,
  };
}
