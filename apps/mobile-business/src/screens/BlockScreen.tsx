import { clockText, intlLocale } from '../american';
import {
  FormButton,
  FormGroup,
  FormSection,
  FormScrollView as ScrollView,
} from '../FormScrollView';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Modal, Text, TextInput, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type TimeBlock } from '../api';
import {
  blockRange,
  sameBlock,
  newBlockExists,
  readBlockWeeks,
  nextFullHour,
  seriesDoneText,
  SERIES_WEEKS,
  shiftTime,
  localToIso,
} from '../blocks';
import { BlockSheet, BlockTimes } from './BlockSheet';
import { clock, minutes, updateCalendarBlock, type CalendarSelection } from '../calendarTouch';
import { addDays, dayTitle, timeIn, todayIn } from '../day';
import { unconfirmedWrite, writeErrorText } from '../guard';
import { useClearFormDraft, useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { VisitsInTheWay } from '../VisitsInTheWay';
import { Button, colors, ErrorText, Heading, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

const STEP = 15;
type BlockField = 'staffId' | 'start' | 'end' | 'weeks' | 'reason';
type FieldErrors = Partial<Record<BlockField, string>>;

function ChoiceButton(props: {
  compact?: boolean;
  label: string;
  selected: boolean;
  error?: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected, disabled: props.disabled }}
      aria-pressed={props.selected}
      accessibilityHint={props.error}
      aria-invalid={props.error ? true : undefined}
      aria-describedby={props.error ? 'block-wholeDay-error' : undefined}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[
        styles.choice,
        props.compact && styles.compact,
        props.selected && styles.selectedChoice,
        props.error && styles.invalidRange,
      ]}
    >
      <Text
        style={[
          styles.choiceLabel,
          props.compact && styles.small,
          props.selected && styles.selectedLabel,
        ]}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function fieldError(field: BlockField | 'wholeDay', message?: string) {
  return message ? (
    <View nativeID={`block-${field}-error`}>
      <ErrorText>! {message}</ErrorText>
    </View>
  ) : null;
}

/**
 * Block calendar time: whose time (a specialist, or the whole salon for an owner or manager),
 * from–to in 15-minute steps and a reason. When visits are in the way the server refuses first;
 * after a warning the time is blocked over them and they stay as they are (owner 26.12.2026).
 * Task 342: "Powtarzaj co tydzień" — the same time for 2–26 weeks; days with visits stay free
 * and are named after saving.
 */
export function BlockScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  date: string;
  today: string;
  timeZone: string;
  selection?: CalendarSelection;
  edit?: TimeBlock;
  targets: { staffId: string | null; name: string | null }[];
  onBack: () => void;
  /** What to tell the person on the day screen. */
  onSaved: (message: string) => void;
}) {
  const { api, t, salon, date, onBack } = props;
  const b = t.blocks;
  const { selection, edit } = props;
  const touch = !!selection || !!edit;
  const step = selection?.step ?? STEP;
  // A block from midnight to midnight: the form shows its days without the hours.
  const lastDay = edit ? todayIn(props.timeZone, new Date(edit.end)) : date;
  const [wholeDay, setWholeDay] = useState(
    () =>
      !!edit &&
      timeIn(edit.start, props.timeZone) === '00:00' &&
      timeIn(edit.end, props.timeZone) === '00:00',
  );
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [first, setFirst] = useState(edit ? todayIn(props.timeZone, new Date(edit.start)) : date);
  const [last, setLast] = useState(wholeDay ? addDays(lastDay, -1) : lastDay);
  const [staffId, setStaffId] = useState<string | null>(() =>
    edit
      ? edit.staffId
      : (selection?.staffId ??
        props.targets.find((x) => x.staffId !== null)?.staffId ??
        props.targets[0]?.staffId ??
        null),
  );
  const [details, setDetails] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const staff = props.targets.filter((target) => target.staffId !== null);
  const searchable = staff.length >= 4;
  const salonOption = props.targets.some((target) => target.staffId === null);
  const currentTarget = props.targets.find((target) => target.staffId === staffId);
  const [stackTargets, setStackTargets] = useState(false);
  const targetLabel = touch ? t.touch.employee : b.who;

  const matches = pickerOpen
    ? (searchable ? props.targets : staff).filter((target) =>
        (target.name ?? b.wholeSalon)
          .toLocaleLowerCase(props.locale)
          .includes(query.trim().toLocaleLowerCase(props.locale)),
      )
    : [];
  const pickerLabel =
    currentTarget?.name ?? (searchable && staffId === null ? b.wholeSalon : t.touch.employee);
  function chooseTarget(id: string | null) {
    setStaffId(id);
    clearField('staffId');
    setPickerOpen(false);
  }
  function openPicker() {
    setQuery('');
    setPickerOpen(true);
  }
  const [from, setFrom] = useState(() =>
    edit
      ? timeIn(edit.start, props.timeZone)
      : selection
        ? clock(selection.start)
        : date === props.today
          ? nextFullHour(props.timeZone)
          : '12:00',
  );
  const [to, setTo] = useState(() =>
    edit
      ? timeIn(edit.end, props.timeZone)
      : selection
        ? clock(selection.end)
        : shiftTime(from, 60),
  );
  const draftKey = `block.${salon.locationId}.${date}.${touch ? (edit?.id ?? [selection?.staffId, selection?.start].join('-')) + '.' : ''}`;
  const [reason, setReason] = useFormDraft(`${draftKey}reason`, edit?.reason ?? '');
  const clearDraft = useClearFormDraft(draftKey);
  const [weekly, setWeekly] = useState(false);
  const [weeks, setWeeks] = useState<number>(SERIES_WEEKS.start);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [fields, setFields] = useState<FieldErrors>({});
  const range = useMemo(() => {
    if (wholeDay && last < first) return null;
    if (wholeDay)
      return {
        start: localToIso(first, '00:00', props.timeZone),
        end: localToIso(last, '24:00', props.timeZone),
      };
    if (first === last && !edit) return blockRange(first, from, to, props.timeZone);
    const start =
      edit &&
      todayIn(props.timeZone, new Date(edit.start)) === first &&
      timeIn(edit.start, props.timeZone) === from
        ? edit.start
        : localToIso(first, from, props.timeZone);
    const end =
      edit &&
      todayIn(props.timeZone, new Date(edit.end)) === last &&
      timeIn(edit.end, props.timeZone) === to
        ? edit.end
        : localToIso(last, to, props.timeZone);
    return Date.parse(start) < Date.parse(end) ? { start, end } : null;
  }, [first, last, from, to, props.timeZone, wholeDay, edit]);
  const targetError = currentTarget ? fields.staffId : b.targetUnavailable;
  const endError = submitted && !range ? b.badRange : fields.end;
  const dayError = !touch && wholeDay ? (endError ?? fields.start) : undefined;
  const reasonError = !touch && submitted && !reason.trim() ? b.reasonRequired : fields.reason;
  const [busy, setBusy] = useState(false);

  /** The warning "there are visits here"; null = closed. */
  const [visits, setVisits] = useState<{ count?: number } | null>(null);
  // What the person agreed to block over visits. A retry of exactly this after a lost answer
  // sends the same request again; any change of the form asks again.
  const agreed = useRef('');

  const attempts = useRef(new Map<string, { before: Set<string>; requestKey: string }>());
  const currentEdit = useRef(edit);
  const checkEdit = useRef(false);
  const removing = useRef(false);
  const saving = useRef(false);

  useEffect(() => {
    if (touch) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!saving.current) onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, touch]);

  function clearField(field: BlockField) {
    setFields((previous) => {
      const next = { ...previous };
      delete next[field];
      if (field === 'start' && previous.end === b.badRange) delete next.end;
      return next;
    });
  }

  function toggleWholeDay() {
    // Whole-day dates are inclusive. Midnight belongs to the end of the preceding day.
    if (!wholeDay && to === '00:00' && last > first) {
      setLast(addDays(last, -1));
      setTo('24:00');
    }
    // A day blocked from midnight to midnight has no hours to go back to.
    if (wholeDay && from === '00:00' && to === '00:00') {
      setFrom('12:00');
      setTo('13:00');
    }
    setWholeDay(!wholeDay);
    clearField('start');
    clearField('end');
  }

  async function save(anyway = false) {
    if (saving.current) return;
    setSubmitted(true);
    setError('');
    setFields({});
    if (!currentTarget || !range || (!touch && !reason.trim())) return;
    saving.current = true;
    setBusy(true);
    try {
      const body = {
        staffId,
        ...range,
        reason: reason.trim(),
      };
      const form = JSON.stringify([body, weekly && weeks]);
      if (anyway) agreed.current = form;
      const allow = agreed.current === form;
      const allowed = allow ? { allowAppointments: true } : {};
      let message = touch ? t.touch.saved : b.added;
      if (edit) {
        const changes = { ...body, reason: body.reason || null, ...allowed };
        const reconcile = async () => {
          const previous = currentEdit.current ?? edit;
          const dates = new Set([first, todayIn(props.timeZone, new Date(previous.start))]);
          for (const day of dates) {
            const rows = await api.timeBlocks(salon.orgId, salon.locationId, day);
            const found = rows.find((row) => row.id === edit.id && !row.deleted);
            if (!found) continue;
            currentEdit.current = found;
            checkEdit.current = false;
            if (sameBlock(found, changes)) return 'saved';
            if (found.version !== previous.version) {
              setError(t.rights.changedMeanwhile);
              return 'stop';
            }
            return 'retry';
          }
          setError(t.error.generic);
          return 'stop';
        };
        const confirmed = checkEdit.current ? await reconcile() : 'retry';
        if (confirmed === 'stop') return;
        if (confirmed === 'retry') {
          checkEdit.current = true;
          try {
            await updateCalendarBlock(
              api,
              salon.orgId,
              salon.locationId,
              currentEdit.current ?? edit,
              changes,
            );
          } catch (e) {
            if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
              const result = await reconcile();
              if (result === 'retry') setError(t.rights.changedMeanwhile);
              if (result !== 'saved') return;
            } else {
              if (!unconfirmedWrite(e)) checkEdit.current = false;
              throw e;
            }
          }
        }
      } else {
        const count = weekly ? weeks : 1;
        const intent = JSON.stringify([salon.orgId, salon.locationId, body, count, allow]);
        const previous = attempts.current.get(intent);
        const rows = await readBlockWeeks(api, salon.orgId, salon.locationId, first, count);
        if (!previous || !newBlockExists(rows, previous.before, body, count, props.timeZone)) {
          // A calendar read can lag behind a committed write or race an in-flight request.
          const attempt = previous ?? {
            before: new Set(rows.map((row) => row.id)),
            requestKey: `block-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
          };
          attempts.current.set(intent, attempt);
          try {
            if (weekly) {
              const made = await api.addTimeBlockSeries(
                salon.orgId,
                salon.locationId,
                {
                  ...body,
                  weeks,
                  ...allowed,
                },
                attempt.requestKey,
              );
              message = seriesDoneText(made, t);
            } else
              await api.addTimeBlock(
                salon.orgId,
                salon.locationId,
                { ...body, ...allowed },
                attempt.requestKey,
              );
          } catch (e) {
            if (
              !unconfirmedWrite(e) &&
              !(e instanceof ApiError && e.code === 'REQUEST_IN_PROGRESS')
            )
              attempts.current.delete(intent);
            throw e;
          }
        }
        attempts.current.delete(intent);
      }
      clearDraft();
      props.onSaved(message);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'APPOINTMENTS_IN_THE_WAY') {
        setVisits({ count: e.affectedCount });
      } else if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
        const issues: FieldErrors = {};
        for (const { path } of e.details) {
          if (path === '') issues.end = b.badRange;
          if (
            path === 'start' ||
            path === 'end' ||
            path === 'reason' ||
            (path === 'weeks' && weekly) ||
            (path === 'staffId' && props.targets.length > 1)
          ) {
            issues[path] = t.error.generic;
          }
        }
        setFields(issues);
        if (!Object.keys(issues).length) setError(writeErrorText(e, t));
      } else {
        setError(writeErrorText(e, t));
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function remove() {
    if (!edit || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      setError('');
      setFields({});
      const retry = removing.current;
      removing.current = true;
      try {
        await api.removeTimeBlock(salon.orgId, salon.locationId, edit.id);
      } catch (e) {
        if (!unconfirmedWrite(e)) removing.current = false;
        if (!(retry && e instanceof ApiError && e.status === 404)) throw e;
      }
      clearDraft();
      props.onSaved(b.removed);
    } catch (e) {
      setError(writeErrorText(e, t));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function changeStart(nextDay: string, value: string) {
    const shiftDays = (Date.parse(nextDay) - Date.parse(first)) / 86400000;
    if (value === from) {
      // Moving the date preserves the inclusive last day, even with a hidden 24:00 end.
      setFirst(nextDay);
      setLast(addDays(last, shiftDays));
      clearField('start');
      return;
    }
    const total = minutes(to) + minutes(value) - minutes(from);
    setLast(addDays(last, shiftDays + Math.floor(total / 1440)));
    setTo(clock(((total % 1440) + 1440) % 1440));
    setFirst(nextDay);
    setFrom(value);
    clearField('start');
  }
  function dateControl(label: string, value: string, change: (day: string) => void) {
    return (
      <View style={styles.row}>
        <Button
          kind="secondary"
          compact
          label="‹"
          a11yLabel={label + ' · ' + t.schedule.earlier}
          disabled={busy}
          onPress={() => change(addDays(value, -1))}
        />
        <Text style={[{ color: colors.text }, styles.date]}>{dayTitle(value, props.locale)}</Text>
        <Button
          kind="secondary"
          compact
          label="›"
          a11yLabel={label + ' · ' + t.schedule.later}
          disabled={busy}
          onPress={() => change(addDays(value, 1))}
        />
      </View>
    );
  }
  const duration = range
    ? Math.round((Date.parse(range.end) - Date.parse(range.start)) / 60000)
    : 0;
  const stepper = (
    label: string,
    value: string,
    set: (v: string) => void,
    min: string,
    max: string,
    field: 'start' | 'end',
    message?: string,
  ) => (
    <View style={styles.stepper}>
      <Text style={styles.label}>{label}</Text>
      <View
        role="group"
        accessibilityLabel={label}
        aria-invalid={!!message}
        aria-describedby={message ? `block-${field}-error` : undefined}
        style={[styles.row, message && styles.invalidRange]}
      >
        <Button
          kind="secondary"
          label="‹"
          a11yLabel={`${label}: ${b.earlier}`}
          disabled={busy || value <= min}
          onPress={() => {
            set(shiftTime(value, -STEP));
            clearField(field);
          }}
        />
        <Text style={styles.time} accessibilityLabel={`${label} ${clockText(value)}`}>
          {clockText(value)}
        </Text>
        <Button
          kind="secondary"
          label="›"
          a11yLabel={`${label}: ${b.later}`}
          disabled={busy || value >= max}
          onPress={() => {
            set(shiftTime(value, STEP));
            clearField(field);
          }}
        />
      </View>
      {fieldError(field, message)}
    </View>
  );

  const shortDate = useMemo(
    () =>
      new Intl.DateTimeFormat(intlLocale(props.locale), {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }),
    [props.locale],
  );
  const summary = [
    currentTarget ? (currentTarget.name ?? b.wholeSalon) : t.touch.employee,
    shortDate.format(new Date(first)) +
      (first === last ? '' : ' – ' + shortDate.format(new Date(last))),
  ].join(' · ');
  function chooseDuration(amount: number) {
    const start = wholeDay && from === '00:00' && to === '00:00' ? '12:00' : from;
    const total = minutes(start) + amount;
    setWholeDay(false);
    if (start !== from) setFrom(start);
    // Keep an exact midnight on the selected day, just like the end picker.
    setTo(clock(total > 1440 ? total - 1440 : total));
    setLast(total > 1440 ? addDays(first, 1) : first);
    clearField('start');
    clearField('end');
  }
  const expanded = details || !!targetError;
  const saveButton = (
    <FormButton
      label={touch ? t.salon.save : b.save}
      busy={busy}
      disabled={!currentTarget}
      onPress={() => save()}
    />
  );
  const reasonField = (
    <FormGroup style={styles.stepper}>
      {!touch && <Text style={styles.label}>{b.reason}</Text>}
      <TextInput
        placeholder={touch ? t.touch.optionalReason : undefined}
        placeholderTextColor={colors.placeholder}
        multiline={touch}
        accessibilityLabel={touch ? t.touch.optionalReason : b.reason}
        aria-required={!touch}
        accessibilityHint={reasonError}
        aria-invalid={!!reasonError}
        aria-describedby={reasonError ? 'block-reason-error' : undefined}
        value={reason}
        editable={!busy}
        onChangeText={(value) => {
          setReason(value);
          clearField('reason');
        }}
        maxLength={200}
        style={[styles.input, touch && styles.reason, reasonError && styles.invalidInput]}
      />
      {fieldError('reason', reasonError)}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </FormGroup>
  );
  const content = (
    <ScrollView
      contentContainerStyle={touch ? styles.content : styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      {touch ? (
        <>
          <View style={styles.row}>
            <Pressable
              testID="block-details"
              accessibilityRole="button"
              accessibilityLabel={summary}
              accessibilityState={{ expanded, disabled: busy }}
              disabled={busy}
              onPress={() => setDetails(!details)}
              style={styles.summary}
            >
              <Text style={styles.name}>
                {summary} {expanded ? '▴' : '▾'}
              </Text>
            </Pressable>
            {edit && !confirmRemove && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.schedule.remove}
                disabled={busy}
                onPress={() => setConfirmRemove(true)}
                style={styles.remove}
              >
                <Text style={styles.red}>{t.schedule.remove}</Text>
              </Pressable>
            )}
          </View>
          {confirmRemove && (
            <View style={styles.stepper}>
              <Text style={{ color: colors.text }}>{t.touch.irreversible}</Text>
              <Button label={t.schedule.yes} busy={busy} onPress={remove} />
              <Button
                kind="secondary"
                label={b.cancel}
                disabled={busy}
                onPress={() => setConfirmRemove(false)}
              />
            </View>
          )}
        </>
      ) : (
        <>
          <View style={styles.row}>
            <Button kind="link" label={t.schedule.back} disabled={busy} onPress={onBack} />
          </View>
          <Heading>{b.add}</Heading>
          <Text style={styles.muted}>{dayTitle(date, props.locale)}</Text>
        </>
      )}
      {(!touch || expanded) && (props.targets.length > 1 || !currentTarget) && (
        <>
          <Text
            style={styles.label}
            onLayout={({ nativeEvent }) => setStackTargets(nativeEvent.layout.height > 21)}
          >
            {targetLabel}
          </Text>
          <View
            role="group"
            accessibilityLabel={targetLabel}
            aria-invalid={!!targetError}
            aria-describedby={targetError ? 'block-staffId-error' : undefined}
            style={[
              stackTargets ? styles.stepper : styles.targetRow,
              targetError && styles.invalidRange,
            ]}
          >
            {!searchable && salonOption && (
              <View style={!stackTargets && styles.segment}>
                <ChoiceButton
                  label={b.wholeSalon}
                  selected={staffId === null}
                  disabled={busy}
                  onPress={() => chooseTarget(null)}
                />
              </View>
            )}
            {staff.length > 0 && (
              <View style={!stackTargets && styles.segment}>
                {staff.length === 1 ? (
                  <ChoiceButton
                    label={staff[0]!.name ?? t.touch.employee}
                    selected={staffId === staff[0]!.staffId}
                    disabled={busy}
                    onPress={() => chooseTarget(staff[0]!.staffId)}
                  />
                ) : (
                  <Button
                    kind="secondary"
                    label={pickerLabel + ' ▾'}
                    a11yLabel={targetLabel + ' · ' + pickerLabel}
                    expanded={pickerOpen}
                    disabled={busy}
                    onPress={openPicker}
                  />
                )}
              </View>
            )}
          </View>
          {pickerOpen && (
            <Modal
              visible
              transparent
              animationType="slide"
              onRequestClose={() => setPickerOpen(false)}
            >
              <View style={styles.overlay}>
                <View style={styles.sheet}>
                  <Text accessibilityRole="header" style={styles.label}>
                    {targetLabel}
                  </Text>
                  {searchable && (
                    <TextInput
                      value={query}
                      onChangeText={setQuery}
                      accessibilityLabel={t.fieldHints.search}
                      placeholder={t.fieldHints.search}
                      style={styles.input}
                      autoCorrect={false}
                    />
                  )}
                  <ScrollView
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={styles.stepper}
                  >
                    {!matches.length && (
                      <Text role="status" style={styles.muted}>
                        {b.noResults}
                      </Text>
                    )}
                    {matches.map((target) => (
                      <ChoiceButton
                        key={target.staffId ?? 'salon'}
                        label={target.name ?? b.wholeSalon}
                        selected={staffId === target.staffId}
                        disabled={busy}
                        onPress={() => chooseTarget(target.staffId)}
                      />
                    ))}
                  </ScrollView>
                  <Button kind="link" label={t.visit.close} onPress={() => setPickerOpen(false)} />
                </View>
              </View>
            </Modal>
          )}
          {fieldError('staffId', targetError)}
        </>
      )}
      {!touch && props.targets.length === 1 && currentTarget && (
        <Text style={{ color: colors.text }}>
          {targetLabel} · {currentTarget.name ?? b.wholeSalon}
        </Text>
      )}
      {touch ? (
        <>
          {expanded && (
            <>
              <View
                role="group"
                accessibilityLabel={t.touch.start}
                aria-invalid={!!fields.start}
                aria-describedby={fields.start ? 'block-start-error' : undefined}
                style={fields.start && styles.invalidRange}
              >
                <Text style={styles.label}>{t.touch.start}</Text>
                {dateControl(t.touch.start, first, (day) => changeStart(day, from))}
              </View>
              <View
                role="group"
                accessibilityLabel={t.touch.end}
                aria-invalid={!!endError}
                aria-describedby={endError ? 'block-end-error' : undefined}
                style={endError && styles.invalidRange}
              >
                <Text style={styles.label}>{t.touch.end}</Text>
                {dateControl(t.touch.end, last, (day) => {
                  setLast(day);
                  clearField('end');
                })}
              </View>
            </>
          )}
          {!wholeDay && (
            <BlockTimes
              t={t}
              step={step}
              disabled={busy}
              from={from}
              to={to}
              start={(value) => changeStart(first, value)}
              end={(value) => {
                setTo(value);
                clearField('end');
              }}
            />
          )}
          {fieldError('start', fields.start)}
          {fieldError('end', endError)}
          <View style={styles.presets}>
            {[30, 60, 120].map((amount) => (
              <ChoiceButton
                key={amount}
                compact
                label={
                  amount === 30 ? '30 ' + t.touch.minuteUnit : amount / 60 + ' ' + t.touch.hourUnit
                }
                selected={!wholeDay && duration === amount}
                disabled={busy}
                onPress={() => chooseDuration(amount)}
              />
            ))}
            <ChoiceButton
              compact
              label={t.touch.wholeDay}
              selected={wholeDay}
              disabled={busy}
              onPress={toggleWholeDay}
            />
          </View>
        </>
      ) : (
        <>
          <ChoiceButton
            label={t.touch.wholeDay}
            selected={wholeDay}
            error={dayError}
            disabled={busy}
            onPress={toggleWholeDay}
          />
          {fieldError('wholeDay', dayError)}
        </>
      )}
      {!touch &&
        !wholeDay &&
        stepper(b.from, from, setFrom, '00:00', '23:45', 'start', fields.start)}
      {!touch && !wholeDay && stepper(b.to, to, setTo, '00:15', '24:00', 'end', endError)}

      <FormSection>
        {touch && reasonField}
        {touch && !edit && (
          <Button
            kind="link"
            label={b.repeat + (weekly ? ' ▴' : ' ▾')}
            a11yLabel={b.repeat}
            expanded={weekly}
            disabled={busy}
            onPress={() => {
              setWeekly(!weekly);
              clearField('weeks');
            }}
          />
        )}
        {!touch && (
          <View style={styles.row}>
            {weekly && (
              <ChoiceButton
                selected={!weekly}
                label={b.once}
                disabled={busy}
                onPress={() => {
                  setWeekly(false);
                  clearField('weeks');
                }}
              />
            )}
            <ChoiceButton
              selected={weekly}
              label={b.repeat}
              disabled={busy}
              onPress={() => setWeekly(true)}
            />
          </View>
        )}
        {weekly ? (
          <View style={styles.stepper}>
            <Text style={styles.label}>{b.weeks}</Text>
            <View
              role="group"
              accessibilityLabel={b.weeks}
              aria-invalid={!!fields.weeks}
              aria-describedby={fields.weeks ? 'block-weeks-error' : undefined}
              style={[styles.row, fields.weeks && styles.invalidRange]}
            >
              <Button
                kind="secondary"
                label="‹"
                a11yLabel={b.fewerWeeks}
                disabled={busy || weeks <= SERIES_WEEKS.min}
                onPress={() => {
                  setWeeks(weeks - 1);
                  clearField('weeks');
                }}
              />
              <Text style={styles.time}>{fill(b.weeksCount, { count: String(weeks) })}</Text>
              <Button
                kind="secondary"
                label="›"
                a11yLabel={b.moreWeeks}
                disabled={busy || weeks >= SERIES_WEEKS.max}
                onPress={() => {
                  setWeeks(weeks + 1);
                  clearField('weeks');
                }}
              />
            </View>
            {fieldError('weeks', fields.weeks)}
            <Text style={styles.muted}>{b.repeatHint}</Text>
          </View>
        ) : null}
        {!touch && reasonField}
        {touch ? (
          saveButton
        ) : (
          <View style={styles.row}>
            {saveButton}
            <Button
              kind="secondary"
              label={b.cancel}
              disabled={busy}
              onPress={() => {
                clearDraft();
                onBack();
              }}
            />
          </View>
        )}
      </FormSection>
      {visits && (
        <VisitsInTheWay
          t={t}
          count={visits.count}
          onBlock={() => {
            setVisits(null);
            void save(true);
          }}
          onBack={() => setVisits(null)}
        />
      )}
    </ScrollView>
  );
  return touch ? (
    <BlockSheet
      busy={busy}
      closeLabel={t.visit.close}
      close={() => {
        if (!saving.current) onBack();
      }}
    >
      {content}
    </BlockSheet>
  ) : (
    content
  );
}

const styles = themedStyles(() => ({
  content: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  summary: { flexGrow: 1, flexBasis: 155, justifyContent: 'center', maxWidth: '100%' },
  name: { fontSize: 17, fontWeight: '600', color: colors.ink },
  remove: { justifyContent: 'center', maxWidth: '100%' },
  red: { color: colors.danger, fontSize: 15, fontWeight: '600' },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  compact: {
    flexGrow: 1,
    paddingHorizontal: 6,
    paddingVertical: 8,
    minHeight: 44,
    backgroundColor: colors.background,
    borderWidth: 0,
  },
  small: { fontSize: 14 },
  reason: { backgroundColor: colors.background, borderWidth: 0, minHeight: 50 },
  screen: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  stepper: { gap: 6 },
  targetRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  segment: { flex: 1, minWidth: 0 },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    maxHeight: '85%',
    padding: 20,
    gap: 12,
    backgroundColor: colors.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  choice: {
    maxWidth: '100%',
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  selectedChoice: { backgroundColor: colors.accent, borderColor: colors.accent },
  choiceLabel: {
    maxWidth: '100%',
    color: colors.ink,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  selectedLabel: { color: colors.onAccent },
  invalidRange: { borderWidth: 1, borderColor: colors.danger, borderRadius: 12 },
  invalidInput: { borderWidth: 1, borderColor: colors.danger },
  label: { marginTop: 8, fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  date: { maxWidth: '100%' },
  time: {
    maxWidth: '100%',
    fontSize: 24,
    fontWeight: '700',
    color: colors.ink,
    minWidth: 80,
    textAlign: 'center',
  },
  muted: { color: colors.muted, fontSize: 15 },
  input: {
    minWidth: 0,
    minHeight: 44,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
}));
