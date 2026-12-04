import { useEffect, useId, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { ApiError, todayIn, type ClientApi, type Locale, type PublicLocation } from '../api';
import { BOOKING_DAYS } from '../booking';
import { errorText, formFailure, validationField, type FormFailure } from '../errors';
import { FieldGroup, FormFeedback } from '../FormFeedback';
import { dayChip, formatDay } from '../format';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, FieldInput, Pressable, switchTouchTarget } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { waitlistChoice, waitlistDays } from '../waitlist';

/** The waiting list's words for the API's refusals (task 50 rules). */
function waitlistErrorText(error: unknown, t: Dictionary): string {
  if (error instanceof ApiError) {
    if (error.code === 'WAITLIST_LIMIT') return t.waitlist.tooMany;
    if (error.code === 'SLOTS_AVAILABLE') return t.waitlist.slotsAvailable;
    if (error.code === 'WAITLIST_DATE') return t.waitlist.badDay;
  }
  return errorText(error, t);
}

/**
 * Task 51: under the free times — "No day that suits you? Tell me when a time frees up". The
 * signed-in client picks a day without free times and gets one email (to the email they signed
 * in with) when a time frees up then. Not signed in: the web booking page has the same form.
 */
export function WaitlistPanel(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  salon: PublicLocation;
  serviceId: string;
  /** undefined = any specialist. */
  staffId?: string;
  /** The days that have free times (they are booked, not waited for). */
  freeDates: string[];
  signedIn: boolean;
}) {
  const { api, t, locale, salon } = props;
  const w = t.waitlist;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [autoBook, setAutoBook] = useState(false);
  const [phone, setPhone] = useState('');
  const [invalidPhone, setInvalidPhone] = useState(false);
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const phoneInput = useRef<ComponentRef<typeof TextInput>>(null);
  const focusIssue = useRef<'phone' | 'name' | null>(null);
  const submitting = useRef(false);
  const awaitingPreferences = useRef(new Set<string>());
  useEffect(
    () => () => {
      submitting.current = false;
    },
    [],
  );
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (busy === null && focusIssue.current) {
      (focusIssue.current === 'phone' ? phoneInput : nameInput).current?.focus();
      focusIssue.current = null;
    }
  }, [busy]);
  const [nameError, setNameError] = useState('');
  const [joinedDates, setJoinedDates] = useState<Record<string, boolean>>({});
  const [lastDate, setLastDate] = useState<string | null>(null);
  const [failure, setFailure] = useState<FormFailure | null>(null);
  const [dateError, setDateError] = useState<{ date: string; message: string } | null>(null);
  const dateErrorId = useId();

  const today = open && props.signedIn ? todayIn(salon.timezone) : null;
  const days = useMemo(
    () =>
      today
        ? waitlistDays(today, props.freeDates, BOOKING_DAYS).map((date) => ({
            date,
            chip: dayChip(date, locale),
            label: formatDay(date, locale),
          }))
        : [],
    [today, props.freeDates, locale],
  );

  if (!open)
    return <Button expanded={false} kind="link" label={w.open} onPress={() => setOpen(true)} />;
  if (!props.signedIn)
    return (
      <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
        {w.signInFirst}
      </Text>
    );

  const join = async (date: string) => {
    if (submitting.current) return;
    setFailure(null);
    setDateError(null);
    setNameError('');
    setInvalidPhone(false);
    const choice = waitlistChoice(date in joinedDates, name, autoBook, phone, salon.timezone);
    if (choice.kind === 'joined') {
      setLastDate(date);
      return;
    }
    setLastDate(null);
    if (choice.kind === 'name') {
      setNameError(w.nameNeeded);
      nameInput.current?.focus();
      return;
    }
    if (choice.kind === 'phone') {
      setInvalidPhone(true);
      phoneInput.current?.focus();
      return;
    }
    submitting.current = true;
    setBusy(date);
    try {
      let auto = autoBook;
      if (!awaitingPreferences.current.has(date)) {
        const result = await withNetworkTimeout(
          api.joinWaitlist(salon.slug, {
            serviceId: props.serviceId,
            ...(props.staffId ? { staffId: props.staffId } : {}),
            date,
            name: choice.name,
            locale,
            ...(choice.phone ? { autoBook: true, phone: choice.phone } : {}),
          }),
        );
        if (!submitting.current) return;
        if (result.alreadyWaiting) awaitingPreferences.current.add(date);
      }
      // A repeat join keeps the original preference. Only retry the read if it fails.
      if (awaitingPreferences.current.has(date)) {
        const { items } = await withNetworkTimeout(api.waitlist());
        if (!submitting.current) return;
        auto = items.some(
          (entry) =>
            entry.salon.slug === salon.slug &&
            entry.serviceId === props.serviceId &&
            entry.staffId === (props.staffId ?? null) &&
            entry.date === date &&
            entry.status === 'waiting' &&
            entry.autoBook,
        );
        awaitingPreferences.current.delete(date);
      }
      setJoinedDates((dates) => ({ ...dates, [date]: auto }));
      setLastDate(date);
    } catch (e) {
      if (!submitting.current) return;
      const field = validationField(e, ['name', 'phone', 'date']);
      if (field === 'phone' || field === 'name') focusIssue.current = field;
      if (field === 'name') setNameError(w.nameNeeded);
      else if (field === 'phone') setInvalidPhone(true);
      else if (
        field === 'date' ||
        (e instanceof ApiError && ['WAITLIST_DATE', 'SLOTS_AVAILABLE'].includes(e.code ?? ''))
      ) {
        setDateError({ date, message: field === 'date' ? w.badDay : waitlistErrorText(e, t) });
      } else setFailure(formFailure(e, t, () => void join(date), waitlistErrorText(e, t)));
    } finally {
      if (submitting.current) {
        submitting.current = false;
        setBusy(null);
      }
    }
  };

  return (
    <View role="region" accessibilityLabel={w.title} style={styles.panel}>
      <Text role="heading" aria-level={3} style={styles.title}>
        {w.title}
      </Text>
      <Text style={styles.muted}>{autoBook ? w.autoLead : w.lead}</Text>
      {days.length === 0 ? (
        <Text role="status" style={styles.muted}>
          {w.noFullDays}
        </Text>
      ) : (
        <>
          <FieldInput
            {...{ ref: nameInput }}
            autoFocus
            placeholderTextColor={colors.muted}
            error={nameError}
            accessibilityLabel={t.book.name}
            placeholder={t.book.name}
            editable={busy === null}
            value={name}
            onChangeText={(value) => {
              setName(value);
              setFailure(null);
              setNameError('');
            }}
            maxLength={100}
            autoComplete="name"
            style={styles.input}
          />
          <View style={styles.autoRow}>
            <Text aria-hidden style={[styles.muted, styles.autoLabel]}>
              {w.autoBook}
            </Text>
            <Switch
              style={switchTouchTarget}
              accessibilityLabel={w.autoBook}
              accessibilityState={{ checked: autoBook, disabled: busy !== null }}
              disabled={busy !== null}
              value={autoBook}
              onValueChange={(value) => {
                setAutoBook(value);
                setFailure(null);
                setInvalidPhone(false);
              }}
            />
          </View>
          {autoBook ? (
            <FieldInput
              placeholderTextColor={colors.muted}
              {...{ ref: phoneInput }}
              accessibilityLabel={t.book.phone}
              error={invalidPhone ? w.phoneForAuto : undefined}
              placeholder={t.book.phone}
              editable={busy === null}
              value={phone}
              onChangeText={(value) => {
                setPhone(value);
                setFailure(null);
                setInvalidPhone(false);
              }}
              autoComplete="tel"
              inputMode="tel"
              style={styles.input}
            />
          ) : null}
          <FieldGroup error={dateError?.message} errorId={dateErrorId}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.days}
            >
              {days.map(({ date, chip, label }) => {
                const on = date in joinedDates;
                const error = dateError?.date === date ? dateError.message : undefined;
                return (
                  <Pressable
                    key={date}
                    accessibilityRole="button"
                    accessibilityLabel={`${w.wait}: ${label}`}
                    accessibilityHint={error}
                    aria-describedby={error ? dateErrorId : undefined}
                    aria-invalid={Boolean(error)}
                    aria-pressed={on}
                    accessibilityState={{
                      selected: on,
                      disabled: busy !== null,
                      busy: busy === date,
                    }}
                    disabled={busy !== null}
                    onPress={() => void join(date)}
                    style={[
                      styles.day,
                      on && styles.dayOn,
                      error && styles.invalidDay,
                      busy === date && { opacity: 0.6 },
                    ]}
                  >
                    <Text style={[styles.week, on && styles.onText]}>{chip.weekday}</Text>
                    <Text style={[styles.number, on && styles.onText]}>{chip.day}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </FieldGroup>
        </>
      )}
      {lastDate ? (
        <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.ok}>
          {fill(joinedDates[lastDate] ? w.joinedAuto : w.joined, {
            day: formatDay(lastDate, locale),
          })}
        </Text>
      ) : null}
      <FormFeedback failure={failure} retryLabel={t.retry} busy={busy !== null} />
    </View>
  );
}

const styles = StyleSheet.create({
  autoRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  autoLabel: { flexGrow: 1, flexBasis: 140 },
  panel: {
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 12,
    marginTop: 4,
  },
  title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  ok: { color: '#1e6b3a', fontSize: 14, lineHeight: 20 },
  input: {
    minHeight: 44,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 17,
    color: colors.ink,
  },
  days: { gap: 8, paddingVertical: 2 },
  day: {
    minWidth: 52,
    minHeight: 44,
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.muted,
    backgroundColor: colors.card,
    alignItems: 'center',
  },
  invalidDay: { borderColor: colors.danger },
  dayOn: { backgroundColor: colors.ink, borderColor: colors.ink, borderStyle: 'solid' },
  week: { color: colors.muted, fontSize: 12, textTransform: 'capitalize' },
  number: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  onText: { color: '#fff' },
});
