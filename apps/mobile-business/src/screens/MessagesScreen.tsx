import { FormGroup, FormScrollView as ScrollView } from '../FormScrollView';
import { onReadRetry, OfflineError } from '../network';
import { type ComponentRef, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Platform,
  Modal,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ApiError, type BusinessApi, type Location } from '../api';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import {
  HOLD_MINUTES,
  messagesChanges,
  submittedFieldsMatch,
  messagesForm,
  problemForPath,
  type NotificationKind,
  REMINDER_HOURS,
  type MessagesForm,
  type MessagesProblem,
} from '../messages';
import { saveProblem } from '../salon';
import { Button, Card, colors, ErrorText, Heading, Pressable, switchTouchTarget } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import {
  LoadingSkeleton,
  SalonReadCache,
  useScreenLifetime,
  withNetworkTimeout,
} from './HistoryScreen';

// Only the request for the current draft may open a preview or release its button.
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

export const locationCache = new SalonReadCache<Location>();

type MessageEdits = Partial<MessagesForm> & { customText?: boolean };
type MessageRow = NotificationKind | 'hold';
type FieldError = MessagesProblem | 'emptyText';
const rowForError: Record<FieldError, MessageRow> = {
  reminderDaysBefore: 'days',
  reminderHoursBefore: 'hours',
  waitlistHoldMinutes: 'hold',
  birthdayEnabled: 'birthday',
  birthdayDiscountPercent: 'birthday',
  birthdayValidityDays: 'birthday',
  winbackEnabled: 'winback',
  winbackDays: 'winback',
  winbackText: 'winback',
  rebookDays: 'rebook',
  rebookText: 'rebook',
  emptyText: 'rebook',
};
type SwitchField =
  'reminderDaysOn' | 'reminderHoursBefore' | 'birthdayEnabled' | 'winbackEnabled' | 'rebookOn';
const noEdits: MessageEdits = {};

export function messageTiming(kind: MessageRow, values: MessagesForm, t: Dictionary) {
  const m = t.messages;
  const days = (n: string) => fill(t.clients.inactiveDays, { days: n });
  switch (kind) {
    case 'days':
      return values.reminderDaysOn ? days(values.reminderDaysBefore) : m.reminderNone;
    case 'hours':
      return values.reminderHoursBefore
        ? fill(m.reminderHours, { n: String(values.reminderHoursBefore) })
        : m.reminderNone;
    case 'hold':
      return fill(m.holdMinutes, { n: String(values.waitlistHoldMinutes) });
    case 'birthday':
      return values.birthdayEnabled ? days(values.birthdayValidityDays) : m.reminderNone;
    case 'winback':
      return values.winbackEnabled ? days(values.winbackDays) : m.reminderNone;
    case 'rebook':
      return values.rebookOn ? days(values.rebookDays) : m.reminderNone;
  }
}

function changedFields(edits: MessageEdits, saved: MessagesForm): MessageEdits {
  const changes = { ...edits };
  for (const key of Object.keys(saved) as (keyof MessagesForm)[]) {
    if (changes[key] === saved[key]) delete changes[key];
  }
  // Switching custom text off still hides a typed template until the switch is turned on again.
  const hidesDraftText = changes.customText === false && changes.rebookText !== undefined;
  if (!hidesDraftText && changes.customText === Boolean(saved.rebookText))
    delete changes.customText;
  return changes;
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
        () => api.location(salon.orgId, salon.locationId, signal),
        undefined,
        signal,
      );
      if (signal.aborted) return;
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
  salon: SalonChoice;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const m = t.messages;
  // The offline banner already announces the outage. Keep the action hint readable locally.
  function actionError(message: string) {
    return message === t.error.network ? (
      <Text style={{ color: colors.danger }}>{message}</Text>
    ) : (
      <ErrorText>{message}</ErrorText>
    );
  }
  const [error, setError] = useState('');
  const [edits, setEdits] = useFormDraft(`messages.${salon.orgId}.${salon.locationId}`, noEdits);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const invalidInput = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (fieldError) invalidInput.current?.focus();
  }, [fieldError]);
  const [selected, setSelected] = useState<MessageRow | null>(null);
  const [requests] = useState(() => new MessagePreviewRequests());
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<{ kind: NotificationKind; text: string } | null>(
    null,
  );
  const cancelPreview = useCallback(() => {
    requests.cancel();
    setPreviewBusy(false);
    setPreviewError(null);
  }, [requests]);
  function showFieldError(problem: FieldError) {
    cancelPreview();
    setSelected(rowForError[problem]);
    setFieldError(problem);
  }
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [failedSwitches, setFailedSwitches] = useState<MessageEdits>({});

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
  const edit = useCallback(
    (fields: MessageEdits) => {
      cancelPreview();
      setEdits((previous) => {
        const next = { ...previous, ...fields };
        return savedForm && !saving.current ? changedFields(next, savedForm) : next;
      });
    },
    [savedForm, setEdits, cancelPreview],
  );

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const customTextEnabled =
    edits.customText ?? (edits.rebookText !== undefined || Boolean(location?.rebookReminderText));
  const invalidDays = fieldError === 'rebookDays';
  const invalidText = fieldError === 'emptyText' || fieldError === 'rebookText';
  const textError =
    fieldError === 'emptyText' ? fill(t.salon.missing, { list: m.rebook }) : m.badText;

  const [preview, setPreview] = useState<{ subject: string; text: string; timing: string } | null>(
    null,
  );
  function row(kind: MessageRow, title: string, editor: ReactNode) {
    const expanded = selected === kind;
    const value = messageTiming(kind, savedForm!, t);
    return (
      <View style={styles.messageRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title + ' — ' + value}
          aria-expanded={expanded}
          accessibilityState={{ expanded }}
          style={styles.summary}
          onPress={() => {
            cancelPreview();
            setSelected(expanded ? null : kind);
          }}
        >
          <Text style={styles.switchLabel}>{title}</Text>
          <Text style={styles.small}>{value}</Text>
          <Text aria-hidden style={styles.small}>
            {expanded ? '▾' : '▸'}
          </Text>
        </Pressable>
        {expanded && editor}
      </View>
    );
  }

  function previewButton(kind: NotificationKind, title: string) {
    async function openPreview() {
      if (!form) return;
      const request = requests.start();
      if (!request) return;
      const signal = lifetime.current!.signal;
      setPreviewBusy(true);
      setPreviewError(null);
      const text =
        kind === 'winback'
          ? form.winbackText.trim()
          : kind === 'rebook'
            ? customTextEnabled
              ? form.rebookText.trim()
              : ''
            : undefined;
      try {
        const letter = await withNetworkTimeout(
          api.notificationPreview(salon.orgId, salon.locationId, kind, text),
          request,
        );
        if (!signal.aborted && !request.aborted)
          setPreview({ ...letter, timing: title + ' — ' + messageTiming(kind, form, t) });
      } catch (e) {
        if (signal.aborted || request.aborted) return;
        if (e instanceof ApiError && e.details.some((d) => d.path === 'salonText')) {
          if (kind === 'winback' && form.winbackEnabled) setFieldError('winbackText');
          else if (kind === 'rebook' && form.rebookOn && customTextEnabled)
            setFieldError('rebookText');
          else setPreviewError({ kind, text: m.badText });
        } else setPreviewError({ kind, text: errorText(e, t) || t.error.network });
      } finally {
        if (!request.aborted) {
          requests.cancel();
          if (!signal.aborted) setPreviewBusy(false);
        }
      }
    }
    return (
      <>
        <Button
          kind="link"
          compact
          label={m.preview}
          a11yLabel={m.preview + ' — ' + title}
          disabled={previewBusy}
          onPress={openPreview}
        />
        {previewError?.kind === kind && actionError(previewError.text)}
      </>
    );
  }

  // After a failed write, announce the confirmed setting. Keep its editor and draft for retry.
  function switchOn(key: SwitchField) {
    return Boolean(
      failedSwitches[key] !== undefined && failedSwitches[key] === edits[key]
        ? savedForm?.[key]
        : form?.[key],
    );
  }

  function toggle(label: string, key: SwitchField, update: (on: boolean) => MessageEdits) {
    return (
      <View style={styles.switchRow}>
        <Text aria-hidden style={styles.switchLabel}>
          {label}
        </Text>
        <Switch
          accessibilityLabel={label}
          style={switchTouchTarget}
          value={switchOn(key)}
          trackColor={{ true: colors.accent, false: colors.line }}
          onValueChange={(on) => {
            setFieldError(null);
            setFailedSwitches((previous) => ({ ...previous, [key]: undefined }));
            edit(update(on));
          }}
        />
      </View>
    );
  }

  function detail(
    field:
      | 'reminderDaysBefore'
      | 'birthdayDiscountPercent'
      | 'birthdayValidityDays'
      | 'winbackDays'
      | 'winbackText',
  ) {
    const invalid = fieldError === field;
    const message =
      field === 'winbackText'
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
        <Text style={styles.label}>{m[field]}</Text>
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

  async function save() {
    if (!location || !form || saving.current) return;
    setError('');
    setInfo('');
    setFieldError(null);
    const checked = messagesChanges(
      location,
      customTextEnabled ? form : { ...form, rebookText: '' },
    );
    if ('problem' in checked) {
      showFieldError(checked.problem);
      return;
    }
    if (form.rebookOn && customTextEnabled && !form.rebookText.trim()) {
      showFieldError('emptyText');
      return;
    }
    if (Object.keys(checked.changes).length === 0) {
      setEdits(noEdits);
      setInfo(m.nothing);
      return;
    }

    function clearSubmittedEdits(saved: Location) {
      setEdits((latest) => {
        if (latest === edits) return noEdits;
        // The person may have continued typing while the request was in flight.
        const remaining = { ...latest };
        for (const field of Object.keys(edits) as (keyof MessageEdits)[]) {
          if (remaining[field] === edits[field]) delete remaining[field];
        }
        return changedFields(remaining, messagesForm(saved));
      });
    }

    const signal = lifetime.current!.signal;
    saving.current = true;
    setBusy(true);
    try {
      // A screen reopened during the write must load the resulting version of the salon.
      locationCache.clear(salon);
      const saved = await locationCache.read(salon, () =>
        withNetworkTimeout(
          api.updateLocation(salon.orgId, salon.locationId, location.version, checked.changes),
        ),
      );
      clearSubmittedEdits(saved);
      if (signal.aborted) return;
      setFailedSwitches({});
      setLocation(saved);
      setForm(messagesForm(saved));
      setInfo(m.saved);
    } catch (e) {
      if (signal.aborted) return;
      if (saveProblem(e) === 'changedMeanwhile') {
        const current = await load();
        if (!current || signal.aborted) return;
        setFailedSwitches({});
        if (submittedFieldsMatch(current, checked.changes)) {
          clearSubmittedEdits(current);
          setInfo(m.saved);
        } else setError(m.changedMeanwhile);
      } else if (e instanceof ApiError && e.status === 400) {
        const problem = e.details.map(({ path }) => problemForPath(path)).find(Boolean);
        if (problem) showFieldError(problem);
        else setError(errorText(e, t) || t.error.network);
      } else {
        setFailedSwitches(edits);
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
      <Hint title={m.title} text={m.hint} />
      {error ? (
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

      {form ? (
        <>
          <Card>
            {row(
              'days',
              m.daysReminder,
              <>
                {toggle(m.daysReminder, 'reminderDaysOn', (reminderDaysOn) => ({ reminderDaysOn }))}
                {form.reminderDaysOn && detail('reminderDaysBefore')}
                {!form.reminderDaysOn && fieldError === 'reminderDaysBefore' && (
                  <ErrorText>! {m.reminderDaysBefore}</ErrorText>
                )}
                {previewButton('days', m.daysReminder)}
              </>,
            )}
            {row(
              'hours',
              m.reminder,
              <>
                {toggle(m.reminder, 'reminderHoursBefore', (on) => ({
                  reminderHoursBefore: on ? location?.reminderHoursBefore || 3 : 0,
                }))}
                <View role="group" accessibilityLabel={m.reminder} style={styles.row}>
                  {REMINDER_HOURS.filter(
                    (hours) => hours === 0 || form.reminderHoursBefore > 0,
                  ).map((hours) => (
                    <Chip
                      key={hours}
                      label={
                        hours === 0 ? m.reminderNone : fill(m.reminderHours, { n: String(hours) })
                      }
                      on={form.reminderHoursBefore === hours}
                      onPress={() => {
                        setFieldError(null);
                        edit({ reminderHoursBefore: hours });
                      }}
                    />
                  ))}
                </View>
                {fieldError === 'reminderHoursBefore' && <ErrorText>! {m.reminder}</ErrorText>}
                {previewButton('hours', m.reminder)}
              </>,
            )}
            {row(
              'hold',
              m.hold,
              <>
                <View role="group" accessibilityLabel={m.hold} style={styles.row}>
                  {HOLD_MINUTES.map((minutes) => (
                    <Chip
                      key={minutes}
                      label={
                        minutes === 0 ? m.holdOff : fill(m.holdMinutes, { n: String(minutes) })
                      }
                      on={form.waitlistHoldMinutes === minutes}
                      onPress={() => {
                        if (fieldError === 'waitlistHoldMinutes') setFieldError(null);
                        edit({ waitlistHoldMinutes: minutes });
                      }}
                    />
                  ))}
                </View>
                {fieldError === 'waitlistHoldMinutes' && <ErrorText>! {m.hold}</ErrorText>}
                <Hint title={m.hold} text={m.holdHint} />
              </>,
            )}
            {row(
              'birthday',
              m.birthday,
              <>
                {toggle(m.birthday, 'birthdayEnabled', (birthdayEnabled) => ({ birthdayEnabled }))}
                {fieldError === 'birthdayEnabled' && <ErrorText>! {m.birthday}</ErrorText>}
                {form.birthdayEnabled && (
                  <>
                    {detail('birthdayDiscountPercent')}
                    {detail('birthdayValidityDays')}
                  </>
                )}
                {previewButton('birthday', m.birthday)}
              </>,
            )}
            {row(
              'winback',
              m.winback,
              <>
                {toggle(m.winback, 'winbackEnabled', (winbackEnabled) => ({ winbackEnabled }))}
                {fieldError === 'winbackEnabled' && <ErrorText>! {m.winback}</ErrorText>}
                {form.winbackEnabled && (
                  <>
                    {detail('winbackDays')}
                    {detail('winbackText')}
                  </>
                )}
                {previewButton('winback', m.winback)}
              </>,
            )}
            {row(
              'rebook',
              m.rebook,
              <>
                {toggle(m.rebookOn, 'rebookOn', (rebookOn) => ({ rebookOn }))}
                {form.rebookOn ? (
                  <>
                    <Text style={styles.label}>{m.rebookDays}</Text>
                    <FormGroup style={{ gap: 4 }}>
                      <TextInput
                        ref={invalidDays ? invalidInput : undefined}
                        accessibilityLabel={m.rebookDays}
                        aria-invalid={invalidDays}
                        accessibilityHint={invalidDays ? m.badDays : undefined}
                        aria-describedby={invalidDays ? 'rebook-days-error' : undefined}
                        value={form.rebookDays}
                        onChangeText={(rebookDays) => {
                          if (invalidDays) setFieldError(null);
                          edit({ rebookDays });
                        }}
                        keyboardType="number-pad"
                        style={[styles.input, invalidDays && styles.invalid]}
                      />
                      {invalidDays && (
                        <View nativeID="rebook-days-error">
                          <ErrorText>! {m.badDays}</ErrorText>
                        </View>
                      )}
                    </FormGroup>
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
                        trackColor={{ true: colors.accent, false: colors.line }}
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
                ) : null}
                {form.rebookOn && <Hint title={m.rebook} text={m.rebookHint} />}
                {previewButton('rebook', m.rebook)}
              </>,
            )}
          </Card>
          <Button label={m.save} busy={busy} onPress={() => void save()} />
        </>
      ) : !error && !offline ? (
        <LoadingSkeleton label={t.loading} />
      ) : null}
      {preview && (
        <Modal visible accessibilityLabel={m.preview} onRequestClose={() => setPreview(null)}>
          <ScrollView contentContainerStyle={styles.screen}>
            <Heading>{preview.subject}</Heading>
            <Text style={styles.muted}>{preview.timing}</Text>
            <Text selectable>{preview.text}</Text>
            <Button label={t.visit.close} onPress={() => setPreview(null)} />
          </ScrollView>
        </Modal>
      )}
    </ScrollView>
  );
}

function Hint({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={'ⓘ — ' + title}
        aria-expanded={open}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.help}
      >
        <Text style={styles.muted}>ⓘ</Text>
      </Pressable>
      {open && <Text style={styles.small}>{text}</Text>}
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
      <Text style={[styles.chipText, props.on && { color: '#fff' }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  messageRow: {
    gap: 4,
    paddingBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  summary: { minHeight: 44, flexDirection: 'row', gap: 8, alignItems: 'center' },
  help: {
    minHeight: 44,
    minWidth: 44,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    alignItems: 'center',
  },
  screen: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  switchRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  switchLabel: { flex: 1, minWidth: 0, fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  info: { color: '#2e7d32', fontSize: 15 },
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
    borderRadius: 999,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 15, color: colors.ink },
});
