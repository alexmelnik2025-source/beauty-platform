import { intlLocale } from '../american';
import { FormGroup, FormScrollView as ScrollView } from '../FormScrollView';
import { onReadRetry, OfflineError } from '../network';
import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Modal,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { ApiError, type BusinessApi, type Locale, type Location } from '../api';
import { errorText } from '../errors';

import {
  type ComebackChanges,
  comebackChanges,
  comebackForm,
  type ComebackForm,
  type ComebackProblem,
} from '../comeback';
import { comebackWords } from '../comebackWords';
import { fill, type Dictionary } from '../i18n';
import { ComebackSettings } from './ComebackSettings';
import {
  BIRTHDAY_SEND_DAYS,
  birthdayExampleDates,
  birthdaySendDays,
  HOLD_MINUTES,
  messagesChanges,
  submittedFieldsMatch,
  messagesForm,
  problemForPath,
  type NotificationKind,
  REMINDER_HOURS,
  type MessagesChanges,
  type MessagesForm,
  type MessagesProblem,
} from '../messages';
import { pluralForm } from '../plural';
import { saveProblem } from '../salon';
import { Button, colors, ErrorText, Heading, Pressable, switchTouchTarget } from '../ui';
import { locationCache } from '../salonReadCache';
import type { SalonChoice } from './SalonsScreen';
import { LoadingSkeleton, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { themedStyles } from '../theme';

// Ignore stale previews when the draft changes or the sheet closes.
export class MessagePreviewRequests {
  private active?: AbortController;

  start() {
    if (this.active) return;
    this.active = new AbortController();
    return this.active.signal;
  }

  cancel() {
    this.active?.abort();
    this.active = undefined;
  }
}

export { locationCache };

type MessageEdits = Partial<MessagesForm> & { customText?: boolean };
type MessageRow = NotificationKind | 'hold';
type FieldError = MessagesProblem | 'emptyText';

const switchColors = (on: boolean) => ({
  trackColor: { true: colors.accent, false: colors.line },
  thumbColor: on ? colors.onAccent : colors.knob,
  ...Platform.select({ web: { activeThumbColor: colors.onAccent } }),
});
const switches: Record<Exclude<MessageRow, 'hold' | 'comeback'>, keyof MessagesForm> = {
  days: 'reminderDaysOn',
  hours: 'reminderHoursBefore',
  rebook: 'rebookOn',
  birthday: 'birthdayEnabled',
  winback: 'winbackEnabled',
};
type NumericField =
  | 'reminderDaysBefore'
  | 'winbackDays'
  | 'birthdayDiscountPercent'
  | 'birthdayValidityDays'
  | 'rebookDays';

/** "1 dzień", "3 dni": in Russian "21 день" is counted like 1, in Polish and the rest it is not. */
function daysText(n: string, t: Dictionary, locale: Locale = 'pl') {
  const forms = t.messages.dayForms;
  const form = pluralForm(locale, Number(n));
  const unit =
    Number(n) === 1
      ? forms.one
      : form === 'one'
        ? forms.endingOne
        : form === 'few'
          ? forms.few
          : forms.many;
  return n + ' ' + unit;
}

function hoursText(n: number, t: Dictionary) {
  const m = t.messages;
  return fill(n === 2 || n === 3 || n === 24 ? m.reminderHoursFew : m.reminderHours, {
    n: String(n),
  });
}

export function messageTiming(
  kind: Exclude<MessageRow, 'comeback'>,
  values: MessagesForm,
  t: Dictionary,
  locale?: Locale,
) {
  const m = t.messages;
  const days = (n: string) =>
    fill(kind === 'days' ? m.beforeDays : m.afterDays, { days: daysText(n, t, locale) });
  switch (kind) {
    case 'days':
      return values.reminderDaysOn ? days(values.reminderDaysBefore) : m.reminderNone;
    case 'hours':
      return values.reminderHoursBefore ? hoursText(values.reminderHoursBefore, t) : m.reminderNone;
    case 'hold':
      return !values.waitlistHoldMinutes
        ? m.everyone
        : fill(m.holdMinutes, { n: String(values.waitlistHoldMinutes) });
    case 'birthday':
      return values.birthdayEnabled
        ? values.birthdayDiscountPercent + '% · ' + daysText(values.birthdayValidityDays, t, locale)
        : m.reminderNone;
    case 'winback':
      return values.winbackEnabled ? days(values.winbackDays) : m.reminderNone;
    case 'rebook':
      return values.rebookOn ? days(values.rebookDays) : m.reminderNone;
  }
}

function validateMessageSettings(saved: Location) {
  if (
    !Number.isSafeInteger(saved?.version) ||
    !Number.isInteger(saved.reminderHoursBefore) ||
    !Number.isInteger(saved.waitlistHoldMinutes) ||
    !Number.isInteger(saved.rebookReminderDays) ||
    (saved.rebookReminderText != null && typeof saved.rebookReminderText !== 'string') ||
    (saved.winbackText != null && typeof saved.winbackText !== 'string')
  ) {
    throw new ApiError(200, 'Invalid message settings');
  }
  return saved;
}

export function useLocationForm<T>(
  api: BusinessApi,
  salon: SalonChoice,
  toForm: (location: Location) => T,
  t: Dictionary,
  setError: (message: string) => void,
) {
  const dictionary = useRef(t);
  dictionary.current = t;
  const [location, setLocation] = useState<Location | null>(null);
  const [form, setForm] = useState<T | null>(null);
  const [offline, setOffline] = useState(false);
  const lifetime = useScreenLifetime(salon);
  const load = useCallback(async () => {
    const signal = lifetime.current!.signal;
    if (signal.aborted) return;
    onReadRetry(signal, () => void load());
    setOffline(false);
    try {
      const saved = await locationCache.read(
        salon,
        () => api.location(salon.orgId, salon.locationId, signal).then(validateMessageSettings),
        undefined,
        signal,
      );
      if (signal.aborted) return;
      // A different screen may have populated the shared cache.
      try {
        validateMessageSettings(saved);
      } catch (e) {
        if (locationCache.peek(salon) === saved) locationCache.clear(salon);
        throw e;
      }
      setError('');
      setLocation(saved);
      setForm(toForm(saved));
      return saved;
    } catch (e) {
      if (!signal.aborted) {
        setOffline(e instanceof OfflineError);
        setError(errorText(e, dictionary.current) || dictionary.current.error.network);
      }
    }
  }, [api, salon, toForm, lifetime, setError]);

  useEffect(() => {
    void load();
  }, [load]);

  return { location, setLocation, form, setForm, lifetime, load, offline };
}

/**
 * Task 208: "Wiadomości do klientów" — the owner or a manager chooses when the reminder email
 * goes, how long a freed time waits for the first person on the waiting list, and switches
 * "Pora na kolejną wizytę" on with the number of days and, if they like, their own words.
 */
export function MessagesScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  /** The app's language: the dates of the birthday example. */
  locale?: Locale;
  salon: SalonChoice;
  onBack: () => void;
}) {
  const { api, t, salon, onBack, locale = 'pl' } = props;
  const m = t.messages;
  const { fontScale } = useWindowDimensions();
  const titles = {
    days: m.daysReminder,
    hours: m.reminder,
    hold: m.hold,
    comeback: comebackWords[locale].title,
    birthday: m.birthday,
    rebook: m.rebook,
    winback: m.winback,
  };
  // The offline banner already announces the outage. Keep the action hint readable locally.
  function actionError(message: string) {
    return message === t.error.network ? (
      <Text style={{ color: colors.danger }}>{message}</Text>
    ) : (
      <ErrorText>{message}</ErrorText>
    );
  }
  const [error, setError] = useState('');
  const [edits, setEdits] = useState<MessageEdits>({});
  const [other, setOther] = useState<Partial<Record<NumericField, boolean>>>({});
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const invalidInput = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (fieldError) invalidInput.current?.focus();
  }, [fieldError]);
  const [selected, setSelected] = useState<MessageRow | null>(null);
  // N13 "Pora wrócić" has a sheet of its own.
  const [comeback, setComeback] = useState<ComebackForm | null>(null);
  const [comebackProblem, setComebackProblem] = useState<ComebackProblem | null>(null);
  function showFieldError(problem: FieldError) {
    setFieldError(problem);
    setOther((previous) => ({ ...previous, [problem]: true }));
  }
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const {
    location,
    setLocation,
    form: savedForm,
    offline,
    setForm,
    lifetime,
    load,
  } = useLocationForm(api, salon, messagesForm, t, setError);
  const form = savedForm && { ...savedForm, ...edits };
  function edit(fields: MessageEdits) {
    if (saving.current) return;
    setError('');
    setEdits((previous) => ({ ...previous, ...fields }));
  }
  function close() {
    if (saving.current) return;
    setSelected(null);
    setEdits({});
    setOther({});
    setComebackProblem(null);
    setFieldError(null);
    setError('');
  }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const customTextEnabled =
    edits.customText ?? (edits.rebookText !== undefined || Boolean(location?.rebookReminderText));
  const invalidText = fieldError === 'emptyText' || fieldError === 'rebookText';
  const textError =
    fieldError === 'emptyText' ? fill(t.salon.missing, { list: m.rebook }) : m.badText;

  function row(kind: MessageRow, last = false) {
    const title = titles[kind];
    const back = kind === 'comeback' ? comebackForm(location!) : null;
    const value =
      kind !== 'comeback'
        ? messageTiming(kind, savedForm!, t, props.locale)
        : !back!.on
          ? m.reminderNone
          : back!.habit
            ? comebackWords[locale].habit
            : fill(m.afterDays, { days: daysText(back!.days, t, locale) });
    const key = kind === 'hold' || kind === 'comeback' ? null : switches[kind];
    const switched = kind !== 'hold';
    const enabled = back ? back.on : key && Boolean(savedForm![key]);
    const stack = !switched && fontScale >= 1.5;
    function open() {
      if (saving.current) return;
      setInfo('');
      setError('');
      setSelected(kind);
      if (back) setComeback({ ...back, on: true });
      if (key)
        setEdits({
          [key]: kind === 'hours' ? savedForm!.reminderHoursBefore || 3 : true,
          ...(kind === 'rebook' && !savedForm!.rebookDays ? { rebookDays: '30' } : {}),
        });
    }
    return (
      <View style={[styles.messageRow, last && { borderBottomWidth: 0 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title + ' — ' + value}
          aria-expanded={selected === kind}
          accessibilityState={{ expanded: selected === kind }}
          style={[styles.summary, switched && styles.switchSummary, stack && styles.stacked]}
          onPress={open}
        >
          <View style={{ flex: stack ? 0 : 1, gap: 3, minWidth: 0 }}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.small}>{switched ? value : m.next}</Text>
          </View>
          {!switched && (
            <Text style={[styles.muted, !stack && styles.summaryValue]}>{value} ›</Text>
          )}
        </Pressable>
        {switched && (
          <Switch
            accessibilityLabel={kind === 'rebook' ? m.rebookOn : title}
            style={switchTouchTarget}
            value={!!enabled}
            disabled={busy}
            {...switchColors(!!enabled)}
            onValueChange={() => {
              if (enabled && back) void send({ comebackEnabled: false });
              else if (enabled && key)
                void save({ ...savedForm!, [key]: kind === 'hours' ? 0 : false });
              else open();
            }}
          />
        )}
      </View>
    );
  }
  function choices(field: NumericField, label: string, values: number[]) {
    const value = form![field];
    const custom = other[field] ?? !values.includes(Number(value));
    return (
      <>
        <Text style={styles.muted}>{label}</Text>
        <View role="group" accessibilityLabel={m[field]} style={styles.row}>
          {values.map((n) => (
            <Chip
              key={n}
              label={String(n) + (field === 'birthdayDiscountPercent' ? '%' : '')}
              on={!custom && Number(value) === n}
              onPress={() => {
                setOther({ ...other, [field]: false });
                if (fieldError === field) setFieldError(null);
                edit({ [field]: String(n) });
              }}
            />
          ))}
          <Chip label={m.other} on={custom} onPress={() => setOther({ ...other, [field]: true })} />
        </View>
        {custom && detail(field)}
      </>
    );
  }
  function detail(field: NumericField | 'winbackText') {
    const invalid = fieldError === field;
    const message =
      field === 'rebookDays'
        ? m.badDays
        : field === 'winbackText'
          ? m.badText
          : fill(m.range, {
              min: field === 'reminderDaysBefore' ? '0' : '1',
              max:
                field === 'reminderDaysBefore'
                  ? '30'
                  : field === 'birthdayDiscountPercent'
                    ? '100'
                    : '365',
            });
    return (
      <>
        {field !== 'rebookDays' && field !== 'winbackDays' && (
          <Text style={styles.label}>{m[field]}</Text>
        )}
        <FormGroup style={{ gap: 4 }}>
          <TextInput
            ref={invalid ? invalidInput : undefined}
            accessibilityLabel={m[field]}
            value={form?.[field]}
            multiline={field === 'winbackText'}
            keyboardType={field === 'winbackText' ? 'default' : 'number-pad'}
            aria-invalid={invalid}
            aria-describedby={invalid ? field + '-error' : undefined}
            accessibilityHint={invalid ? message : undefined}
            scrollEnabled={field !== 'winbackText'}
            style={[
              styles.input,
              field === 'winbackText' && styles.multiline,
              invalid && styles.invalid,
            ]}
            onChangeText={(value) => {
              if (invalid) setFieldError(null);
              if (field !== 'winbackText') setOther((previous) => ({ ...previous, [field]: true }));
              edit({ [field]: value });
            }}
          />
          {invalid && (
            <View nativeID={field + '-error'}>
              <ErrorText>! {message}</ErrorText>
            </View>
          )}
        </FormGroup>
      </>
    );
  }

  async function save(draft: MessagesForm) {
    if (!location || saving.current) return;
    setError('');
    setInfo('');
    setFieldError(null);
    const checked = messagesChanges(
      location,
      customTextEnabled ? draft : { ...draft, rebookText: '' },
    );
    if ('problem' in checked) {
      showFieldError(checked.problem);
      return;
    }
    if (draft.rebookOn && customTextEnabled && !draft.rebookText.trim()) {
      showFieldError('emptyText');
      return;
    }
    await send(checked.changes);
  }

  async function saveComeback() {
    if (!location || !comeback || saving.current) return;
    setError('');
    setInfo('');
    const checked = comebackChanges(location, comeback);
    if ('problem' in checked) return setComebackProblem(checked.problem);
    await send(checked.changes);
  }

  async function send(changes: MessagesChanges & ComebackChanges) {
    if (!location || saving.current) return;
    setError('');
    setInfo('');
    if (Object.keys(changes).length === 0) {
      close();
      setInfo(m.nothing);
      return;
    }

    function finish() {
      setEdits({});
      setSelected(null);
      setOther({});
      setInfo(m.saved);
    }
    const signal = lifetime.current!.signal;
    saving.current = true;
    setBusy(true);
    try {
      // A screen reopened during the write must load the resulting version of the salon.
      locationCache.clear(salon);
      const saved = await locationCache.read(salon, () =>
        withNetworkTimeout(
          api.updateLocation(salon.orgId, salon.locationId, location.version, changes),
        ).then((result) => {
          if (!Number.isSafeInteger(result?.version) || !submittedFieldsMatch(result, changes)) {
            throw new ApiError(200, 'Unconfirmed message settings');
          }
          return validateMessageSettings({ ...location, ...result });
        }),
      );

      if (signal.aborted) return;

      setLocation(saved);
      setForm(messagesForm(saved));
      finish();
    } catch (e) {
      if (signal.aborted) return;
      if (saveProblem(e) === 'changedMeanwhile') {
        const current = await load();
        if (!current || signal.aborted) return;

        if (submittedFieldsMatch(current, changes)) {
          finish();
        } else setError(m.changedMeanwhile);
      } else if (e instanceof ApiError && e.status === 400) {
        const problem = e.details.map(({ path }) => problemForPath(path)).find(Boolean);
        if (problem && selected) showFieldError(problem);
        else setError(errorText(e, t) || t.error.network);
      } else {
        setError(errorText(e, t) || t.error.network);
      }
    } finally {
      saving.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View style={styles.row}>
        <Button kind="link" label={m.back} onPress={onBack} />
      </View>
      <Heading>{m.title}</Heading>
      {error && !selected ? (
        <>
          {actionError(error)}
          {!form && !offline && (
            <Button
              kind="secondary"
              label={t.retry}
              onPress={() => {
                setError('');
                void load();
              }}
            />
          )}
        </>
      ) : null}
      {info ? (
        <Text role="status" style={styles.info}>
          {info}
        </Text>
      ) : null}

      {savedForm ? (
        <>
          <Text role="heading" style={styles.group}>
            {m.before}
          </Text>
          <View style={styles.card}>
            {row('days')}
            {row('hours', true)}
          </View>
          <Text role="heading" style={styles.group}>
            {m.returnGroup}
          </Text>
          <View style={styles.card}>
            {row('comeback')}
            {/* N13: the new message takes the old one over. */}
            {location?.comebackEnabled ? null : row('rebook')}
            {row('winback')}
            {row('birthday', true)}
          </View>
          <Text role="heading" style={styles.group}>
            {m.waitlist}
          </Text>
          <View style={styles.card}>{row('hold', true)}</View>
        </>
      ) : !error && !offline ? (
        <LoadingSkeleton label={t.loading} />
      ) : null}
      {selected && form && (
        <Modal visible transparent onRequestClose={close}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.overlay}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.visit.close}
              onPress={close}
              style={{ flex: 1 }}
            />
            <View style={styles.sheet}>
              <View style={styles.handle} />
              <ScrollView contentContainerStyle={styles.content}>
                <Heading>{titles[selected]}</Heading>
                <View pointerEvents={busy ? 'none' : 'auto'} style={{ gap: 12 }}>
                  {selected === 'comeback' && comeback && (
                    <ComebackSettings
                      form={comeback}
                      location={location!}
                      locale={locale}
                      t={t}
                      problem={comebackProblem}
                      api={api}
                      salon={salon}
                      onChange={(change) => {
                        setComebackProblem(null);
                        setComeback({ ...comeback, ...change });
                      }}
                    />
                  )}
                  {selected === 'days' &&
                    choices('reminderDaysBefore', m.dayQuestion, [1, 2, 3, 7])}
                  {selected === 'hours' && (
                    <View role="group" accessibilityLabel={m.reminder} style={styles.row}>
                      {REMINDER_HOURS.filter(Boolean).map((n) => (
                        <Chip
                          key={n}
                          label={hoursText(n, t)}
                          on={form.reminderHoursBefore === n}
                          onPress={() => {
                            setFieldError(null);
                            edit({ reminderHoursBefore: n });
                          }}
                        />
                      ))}
                    </View>
                  )}
                  {selected === 'hold' && (
                    <View role="group" accessibilityLabel={m.hold} style={styles.row}>
                      {HOLD_MINUTES.map((n) => (
                        <Chip
                          key={n}
                          label={n ? fill(m.holdMinutes, { n: String(n) }) : m.holdOff}
                          on={form.waitlistHoldMinutes === n}
                          onPress={() => {
                            setFieldError(null);
                            edit({ waitlistHoldMinutes: n });
                          }}
                        />
                      ))}
                    </View>
                  )}
                  {selected === 'birthday' && (
                    <>
                      {choices('birthdayDiscountPercent', m.discount, [5, 10, 15])}
                      {choices('birthdayValidityDays', m.validity, [7, 14, 30])}
                      <Text style={styles.muted}>{m.birthdaySendDaysBefore}</Text>
                      <View
                        role="group"
                        accessibilityLabel={m.birthdaySendDaysBefore}
                        style={styles.row}
                      >
                        {BIRTHDAY_SEND_DAYS.map((n) => (
                          <Chip
                            key={n}
                            label={n ? m.birthdaySendBefore : m.birthdaySendOnDay}
                            on={(form.birthdaySendDaysBefore ?? birthdaySendDays(location!)) === n}
                            onPress={() => {
                              if (fieldError === 'birthdaySendDaysBefore') setFieldError(null);
                              edit({ birthdaySendDaysBefore: n });
                            }}
                          />
                        ))}
                      </View>
                    </>
                  )}
                  {selected === 'winback' && (
                    <>
                      {choices('winbackDays', m.winbackDays, [30, 60, 90])}
                      {detail('winbackText')}
                    </>
                  )}
                  {selected === 'rebook' && (
                    <>
                      {choices('rebookDays', m.rebookDays, [14, 30, 60])}
                      <View style={styles.switchRow}>
                        <Text aria-hidden style={styles.switchLabel}>
                          {m.rebookText}
                        </Text>
                        <Switch
                          style={switchTouchTarget}
                          accessibilityLabel={m.rebookText}
                          value={customTextEnabled}
                          onValueChange={(enabled) => {
                            if (invalidText) setFieldError(null);
                            edit({ customText: enabled });
                          }}
                          {...switchColors(customTextEnabled)}
                        />
                      </View>
                      {customTextEnabled && (
                        <FormGroup style={{ gap: 4 }}>
                          <TextInput
                            ref={invalidText ? invalidInput : undefined}
                            accessibilityLabel={m.rebookText}
                            aria-invalid={invalidText}
                            accessibilityHint={invalidText ? textError : undefined}
                            aria-describedby={invalidText ? 'rebook-text-error' : undefined}
                            placeholder={m.rebookPlaceholder}
                            placeholderTextColor={colors.placeholder}
                            value={form.rebookText}
                            onChangeText={(rebookText) => {
                              if (invalidText) setFieldError(null);
                              edit({ customText: true, rebookText });
                            }}
                            multiline
                            scrollEnabled={false}
                            style={[styles.input, styles.multiline, invalidText && styles.invalid]}
                          />
                          {invalidText && (
                            <View nativeID="rebook-text-error">
                              <ErrorText>! {textError}</ErrorText>
                            </View>
                          )}
                        </FormGroup>
                      )}
                    </>
                  )}
                </View>
                {fieldError &&
                  [
                    'birthdayEnabled',
                    'birthdaySendDaysBefore',
                    'winbackEnabled',
                    'reminderHoursBefore',
                    'waitlistHoldMinutes',
                  ].includes(fieldError) && <ErrorText>! {t.error.generic}</ErrorText>}
                {selected !== 'hold' && selected !== 'comeback' && (
                  <Letter
                    api={api}
                    salon={salon}
                    t={t}
                    kind={selected}
                    locale={props.locale ?? 'pl'}
                    sendDaysBefore={form.birthdaySendDaysBefore ?? birthdaySendDays(location!)}
                    form={form}
                    custom={customTextEnabled}
                    paused={busy || !!error}
                  />
                )}
                {error ? actionError(error) : null}
                <Button
                  label={m.save}
                  busy={busy}
                  onPress={() => void (selected === 'comeback' ? saveComeback() : save(form))}
                />
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
    </ScrollView>
  );
}

export async function readMessagePreview(
  request: ReturnType<BusinessApi['notificationPreview']>,
  signal: AbortSignal,
) {
  const preview = await withNetworkTimeout(request, signal);
  if (
    typeof preview?.subject !== 'string' ||
    !preview.subject.trim() ||
    typeof preview.text !== 'string' ||
    !preview.text.trim()
  ) {
    throw new ApiError(200, 'Invalid notification preview');
  }
  return preview;
}

function Letter({
  api,
  salon,
  t,
  kind,
  locale,
  sendDaysBefore,
  form,
  custom,
  paused,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  kind: NotificationKind;
  locale: Locale;
  /** The birthday gift: 7 days before the birthday or on it (0). */
  sendDaysBefore: number;
  form: MessagesForm;
  custom: boolean;
  paused: boolean;
}) {
  const m = t.messages;
  const text =
    kind === 'winback'
      ? form.winbackText.trim()
      : kind === 'rebook'
        ? custom
          ? form.rebookText.trim()
          : ''
        : undefined;
  const [letter, setLetter] = useState<{ subject: string; text: string }>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (paused) return;
    setLetter(undefined);
    setError('');
    if (kind === 'birthday' || (text && text.length > 500)) return;
    const requests = new MessagePreviewRequests();
    const timer = setTimeout(async () => {
      const signal = requests.start()!;
      try {
        const result = await readMessagePreview(
          api.notificationPreview(salon.orgId, salon.locationId, kind, text),
          signal,
        );
        if (!signal.aborted) setLetter(result);
      } catch (e) {
        if (!signal.aborted) setError(errorText(e, t) || t.error.network);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      requests.cancel();
    };
  }, [api, salon, kind, text, retry, t, paused]);
  if ((text && text.length > 500) || (paused && !letter && kind !== 'birthday')) return null;
  const example = kind === 'birthday' ? birthdayExampleDates(form, sendDaysBefore) : null;
  const dayMonth = (date: Date) =>
    new Intl.DateTimeFormat(intlLocale(locale), {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'long',
    }).format(date);
  return (
    <View style={[styles.letter, kind !== 'birthday' && { minHeight: 156 }]}>
      <Text style={styles.small}>{kind === 'birthday' ? m.previewMessage : m.preview}</Text>
      {kind === 'birthday' ? (
        <>
          <Text style={styles.letterText}>
            {sendDaysBefore > 0 && example
              ? fill(m.birthdayExampleEarly, {
                  percent: form.birthdayDiscountPercent,
                  days: daysText(form.birthdayValidityDays, t, locale),
                  date: dayMonth(example.validThrough),
                })
              : fill(m.birthdayExample, {
                  percent: form.birthdayDiscountPercent,
                  days: daysText(form.birthdayValidityDays, t, locale),
                })}
          </Text>
          {example && (
            <Text style={styles.small}>
              {fill(m.birthdayExampleNote, {
                birthday: dayMonth(example.birthday),
                sent: dayMonth(example.sent),
              })}
            </Text>
          )}
        </>
      ) : letter ? (
        <>
          <Text role="heading" style={styles.title}>
            {letter.subject}
          </Text>
          <Text style={{ color: colors.text }} selectable>
            {letter.text}
          </Text>
        </>
      ) : error ? (
        <>
          <Text style={styles.small}>{error}</Text>
          <Button label={t.retry} kind="link" onPress={() => setRetry(retry + 1)} />
        </>
      ) : (
        <Text style={{ color: colors.text }}>{t.loading}</Text>
      )}
    </View>
  );
}

function Chip(props: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      aria-pressed={props.on}
      accessibilityState={{ selected: props.on }}
      onPress={props.onPress}
      style={[styles.chip, props.on && styles.chipOn]}
    >
      <Text style={[styles.chipText, props.on && { color: colors.onAccent }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    maxHeight: '90%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  handle: {
    width: 40,
    height: 4,
    backgroundColor: colors.line,
    borderRadius: 4,
    alignSelf: 'center',
    marginVertical: 12,
  },
  content: { paddingHorizontal: 18, paddingBottom: 36, gap: 14 },
  letter: { padding: 14, backgroundColor: colors.background, borderRadius: 14, gap: 6 },
  letterText: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  group: { marginTop: 8, fontSize: 15, fontWeight: '700', color: colors.ink },
  card: {
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    paddingVertical: 10,
  },
  switchSummary: { paddingRight: 8 },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  summaryValue: { maxWidth: '42%' },
  summary: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 16, fontWeight: '600', color: colors.ink },
  screen: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  switchRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  switchLabel: { flex: 1, minWidth: 0, fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  info: { color: colors.success, fontSize: 15 },
  input: {
    minHeight: 44,
    minWidth: 44,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  invalid: { borderColor: colors.danger },
  multiline: {
    minHeight: 80,
    textAlignVertical: 'top',
    ...Platform.select({ web: { fieldSizing: 'content' } }),
  },
  chip: {
    minWidth: 44,
    minHeight: 44,
    maxWidth: '100%',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 7,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { maxWidth: '100%', fontSize: 15, color: colors.ink },
}));
