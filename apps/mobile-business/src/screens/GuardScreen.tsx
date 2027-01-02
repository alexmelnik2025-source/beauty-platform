import { listGap } from '../listGap';
import { FormView, FormCard, FormButton, FormGroup, renderFormScroll } from '../FormScrollView';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { FlatList, Text, TextInput, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type CancellationGuard,
  type GuardedClients,
  type Locale,
} from '../api';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import {
  actionLine,
  alreadyReleased,
  unconfirmedWrite,
  writeErrorText,
  clientReasons,
  GUARD_ACTIONS,
  guardForm,
  guardRulesToSave,
  guardToSave,
  hasRule,
  ruleLines,
  type GuardForm,
  guardFieldProblems,
  type GuardProblem,
  type MarkedClient,
} from '../guard';
import { fill, type Dictionary } from '../i18n';
import { currencySign } from '../money';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { useBackButton, useLeaveCheck } from './SaveBar';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { themedStyles } from '../theme';
type ReleaseError = { message: string; note: boolean };
const settingsCache = new SalonReadCache<CancellationGuard>();
const clientsCache = new SalonReadCache<GuardedClients>();

// Reject incomplete responses before caching them so retry fetches fresh data.
function checkedSettings(value: CancellationGuard) {
  if (
    typeof value?.enabled !== 'boolean' ||
    !GUARD_ACTIONS.includes(value.action) ||
    !Number.isInteger(value.version) ||
    !Number.isInteger(value.windowHours) ||
    ![value.maxChanges, value.maxNoShows, value.lateCancelMinutes].every(
      (limit) => limit === null || Number.isInteger(limit),
    )
  )
    throw new ApiError(502, 'Incomplete guard settings');
  return value;
}

function validCount(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function checkedClients(value: GuardedClients) {
  if (
    typeof value?.currency !== 'string' ||
    !value.currency.trim() ||
    !Array.isArray(value.items) ||
    !value.items.every(
      (client) =>
        typeof client?.customerId === 'string' &&
        client.customerId.trim() &&
        typeof client.name === 'string' &&
        Array.isArray(client.reasons) &&
        (!client.reasons.includes('changes') || validCount(client.changes)) &&
        (!client.reasons.includes('late_cancel') || validCount(client.lateCancellations)) &&
        (!client.reasons.includes('no_shows') || validCount(client.noShows)),
    )
  )
    throw new ApiError(502, 'Incomplete guarded clients');
  return value;
}

/**
 * Task 207: "Ochrona przed odwołaniami" — the owner or a manager sees the salon's rules,
 * switches the protection on or off (switching off asks first) and lifts a marked client's
 * block with an optional note. Task 349: "Zmień zasady" — which rules count (often cancels or
 * moves within N days, cancels late, misses visits) and what happens then.
 */
type GuardProps = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  onBack: () => void;
};
export function GuardScreen(props: GuardProps) {
  const { orgId, locationId, role } = props.salon;
  // Drop private rows and pending actions before rendering a different salon.
  return <SalonGuard key={JSON.stringify([orgId, locationId, role])} {...props} />;
}

function SalonGuard(props: GuardProps) {
  const { api, t, salon, onBack } = props;
  const g = t.guard;
  const [settings, setSettings] = useState<CancellationGuard | null>(null);
  const [marked, setMarked] = useState<GuardedClients | null>(null);
  const [error, setError] = useState('');
  const [accessDenied, setAccessDenied] = useState(false);
  const [info, setInfo] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [askOff, setAskOff] = useState(false);
  const draftKey = `guard.${salon.orgId}.${salon.locationId}`;
  const [releaseId, setReleaseId] = useFormDraft<string | null>(`${draftKey}.releaseId`, null);
  const [phase, setPhase] = useState<'saving' | 'refreshing' | null>(null);
  const pending = useRef<typeof phase>(null);
  const busy = phase !== null;
  const [edits, setEdits] = useFormDraft<Partial<GuardForm> | null>(`${draftKey}.rules`, null);
  const savedForm = settings && guardForm(settings);
  const form = savedForm && edits && { ...savedForm, ...edits };

  const [attemptedSave, setAttemptedSave] = useState(false);
  const checked = settings && form ? guardRulesToSave(settings, form) : null;
  const [serverProblems, setServerProblems] = useState<GuardProblem[]>([]);
  const [releaseError, setReleaseError] = useState<ReleaseError | null>(null);
  const [rulesError, setRulesError] = useState('');
  const dirty = form && JSON.stringify(savedForm) !== JSON.stringify(form);
  const hasProblem = (field: GuardProblem) =>
    (attemptedSave && checked && !checked.ok && checked.problem === field) ||
    serverProblems.includes(field);

  const lifetime = useScreenLifetime(salon);
  const latestRead = useRef(0);
  const uncertain = useRef(new Map<string, string | null>());
  type Part = 'settings' | 'clients';
  const [failed, setFailed] = useState<Part[]>([]);
  const load = useCallback(
    async (parts: Part[] = ['settings', 'clients']) => {
      const revision = ++latestRead.current;
      const signal = lifetime.current!.signal;
      const active = () => !signal.aborted && revision === latestRead.current;
      if (!active()) return;
      setFailed((current) => (current.length ? [] : current));
      setAccessDenied(false);
      const failures: Part[] = [];
      await Promise.all(
        parts.map(async (part) => {
          try {
            if (part === 'settings') {
              const value = await settingsCache.read(
                salon,
                () =>
                  api.guardSettings(salon.orgId, salon.locationId, signal).then(checkedSettings),
                '',
                signal,
              );
              if (active()) setSettings(value);
            } else {
              const value = await clientsCache.read(
                salon,
                () =>
                  api.guardedClients(salon.orgId, salon.locationId, signal).then(checkedClients),
                '',
                signal,
              );
              if (active()) setMarked(value);
            }
          } catch (e) {
            if (!active()) return;
            if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
              latestRead.current++;
              settingsCache.clear(salon);
              clientsCache.clear(salon);
              setSettings(null);
              setMarked(null);
              setInfo('');
              setAccessDenied(e.status === 403);
              setError(errorText(e, t));
              setFailed(['settings', 'clients']);
              return;
            }
            failures.push(part);
            if (pending.current !== 'refreshing') setError(errorText(e, t));
          }
        }),
      );
      if (active() && failures.length) setFailed(failures);
    },
    [api, salon, t, lifetime],
  );

  useEffect(() => {
    // A specialist’s settings grant may have changed since the previous visit.
    if (salon.role === 'staff') {
      settingsCache.clear(salon);
      clientsCache.clear(salon);
    }
    void load();
  }, [load, salon]);

  const check = useLeaveCheck({
    t,
    dirty: !!dirty,
    what: t.settings.changed.guard,
    busy,
    save: saveRules,
    discard: closeRules,
  });
  function closeRules() {
    setEdits(null);
    setAttemptedSave(false);
    setServerProblems([]);
    setRulesError('');
  }
  function back() {
    if (pending.current === 'saving') return;
    if (phase) onBack();
    else check.leave(onBack);
  }
  useBackButton(back);

  async function run(
    action: (signal: AbortSignal) => Promise<void>,
    done: string,
    source: 'rules' | 'release' | 'switch' = 'switch',
  ): Promise<boolean> {
    if (pending.current) return false;
    const setPending = (next: typeof phase) => {
      pending.current = next;
      setPhase(next);
    };
    const refresh = () => {
      setPending('refreshing');
      return load();
    };
    setPending('saving');
    setError('');
    setReleaseError(null);
    setInfo('');
    setServerProblems([]);
    setRulesError('');
    const signal = lifetime.current!.signal;
    try {
      await action(signal);
      clientsCache.clear(salon);
      if (signal.aborted) return false;
      setError('');
      setInfo(done);
      await refresh();
      return true;
    } catch (e) {
      if (signal.aborted) return false;
      setInfo('');
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        latestRead.current++;
        settingsCache.clear(salon);
        clientsCache.clear(salon);
        setAccessDenied(e instanceof ApiError && e.status === 403);
        setSettings(null);
        setMarked(null);
        setFailed(['settings', 'clients']);
        setError(errorText(e, t));
      } else if (e instanceof ApiError && e.status === 409) {
        settingsCache.clear(salon);
        clientsCache.clear(salon);
        setMarked(null);
        setError(g.conflict);
        await refresh();
      } else {
        const fields =
          source === 'rules' && e instanceof ApiError ? guardFieldProblems(e.details) : [];
        if (fields.length) setServerProblems(fields);
        else if (source === 'release') {
          const message = writeErrorText(e, t);
          if (message)
            setReleaseError({
              message,
              note: e instanceof ApiError && e.details.some((issue) => issue.path === 'note'),
            });
        } else if (source === 'rules') setRulesError(writeErrorText(e, t));
        else setError(writeErrorText(e, t));
      }
      return false;
    } finally {
      if (!signal.aborted) setPending(null);
    }
  }

  async function saveSettings(next: CancellationGuard, signal: AbortSignal) {
    const saved = await withNetworkTimeout(
      api.saveGuardSettings(salon.orgId, salon.locationId, next).then(checkedSettings),
      signal,
    );
    settingsCache.set(salon, saved);
    if (!signal.aborted) {
      setSettings(saved);
      setMarked(null);
    }
  }

  function switchTo(enabled: boolean) {
    if (!settings) return;
    if (enabled && !hasRule(settings)) return setError(g.needRule);
    void run(
      async (signal) => {
        await saveSettings(guardToSave(settings, enabled), signal);
        if (!signal.aborted) setAskOff(false);
      },
      enabled ? g.turnedOn : g.turnedOff,
    );
  }

  function changeRule<K extends keyof GuardForm>(key: K, value: GuardForm[K]) {
    setServerProblems((fields) => fields.filter((field) => field !== key));
    setRulesError('');
    if (!savedForm) return;
    setEdits((current) => {
      const next = { ...current };
      if (savedForm[key] === value) delete next[key];
      else next[key] = value;
      // A colleague can disable a rule while its threshold is being edited.
      // Keep that input visible for review after a version conflict.
      const keepToggle = (toggle: 'changesOn' | 'lateOn' | 'noShowsOn', edited: boolean) => {
        if (edited) next[toggle] ??= savedForm[toggle];
        else if (next[toggle] === savedForm[toggle]) delete next[toggle];
      };
      keepToggle('changesOn', next.changes !== undefined || next.windowDays !== undefined);
      keepToggle('lateOn', next.lateMinutes !== undefined);
      keepToggle('noShowsOn', next.noShows !== undefined);
      return next;
    });
  }

  async function saveRules(): Promise<boolean> {
    if (!checked) return false;
    setAttemptedSave(true);
    if (!checked.ok) return false;
    return run(
      async (signal) => {
        await saveSettings(checked.save, signal);
        setEdits(null);
      },
      g.rulesSaved,
      'rules',
    );
  }

  function release(customerId: string, note: string, clearNote: () => void) {
    void run(
      async (signal) => {
        let released = false;
        const client = marked?.items.find((item) => item.customerId === customerId);
        const previous = client?.releasedAt ?? null;
        // Automatic marks disappear when another manager releases them. A personal
        // booking rule can keep the client on the list even after a release.
        const beforeRetry = uncertain.current.get(customerId);
        const checkRelease = async () => {
          const list = await withNetworkTimeout(
            api.guardedClients(salon.orgId, salon.locationId, signal).then(checkedClients),
            signal,
          );
          return alreadyReleased(
            list,
            customerId,
            beforeRetry === undefined ? previous : beforeRetry,
          );
        };
        if (client?.rule === 'salon' || beforeRetry !== undefined) {
          released = await checkRelease();
        }
        if (!released) {
          uncertain.current.set(customerId, previous);
          let result;
          try {
            result = await withNetworkTimeout(
              api.releaseGuard(salon.orgId, salon.locationId, customerId, note),
              signal,
            );
          } catch (e) {
            if (!unconfirmedWrite(e)) uncertain.current.delete(customerId);
            throw e;
          }
          const confirmed =
            result?.customerId === customerId &&
            typeof result.releasedAt === 'string' &&
            Number.isFinite(Date.parse(result.releasedAt)) &&
            result.releasedAt !== previous;
          // A partial response may follow a committed write. Verify without resubmitting.
          if (!confirmed && !(await checkRelease()))
            throw new ApiError(502, 'Unconfirmed guard release');
        }
        uncertain.current.delete(customerId);
        setMarked(
          (current) =>
            current && {
              ...current,
              items: current.items.filter((item) => item.customerId !== customerId),
            },
        );
        clearNote();
        setReleaseId(null);
      },
      g.released,
      'release',
    );
  }

  const rules = useMemo(() => (settings ? ruleLines(settings, t) : []), [settings, t]);
  const openRelease = useCallback(
    (id: string) => {
      setReleaseError(null);
      setReleaseId(id);
    },
    [setReleaseId],
  );

  return (
    <FlatList
      renderScrollComponent={renderFormScroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      data={marked?.items ?? []}
      ListHeaderComponentStyle={marked ? gaps.header : undefined}
      ItemSeparatorComponent={gaps.row}
      keyExtractor={(client) => client.customerId}
      ListHeaderComponent={
        <View style={styles.header}>
          <View style={styles.row}>
            <Button kind="link" label={g.back} disabled={phase === 'saving'} onPress={back} />
            {settings ? (
              <Button
                kind="link"
                label="ⓘ"
                a11yLabel={`${t.navigation.more}: ${g.title}`}
                expanded={showHint}
                onPress={() => setShowHint((open) => !open)}
              />
            ) : null}
          </View>
          <Heading>{g.title}</Heading>
          {accessDenied ? (
            <Text style={styles.muted}>
              {`${t.rights.title} · ${g.title}: ${t.rights.deny}. ${t.rights.ownerOnly}`}
            </Text>
          ) : null}
          {info ? (
            <Text role="status" style={styles.info}>
              {info}
            </Text>
          ) : null}
          {error ? <ErrorText>{error}</ErrorText> : null}

          {failed.length ? (
            <Button
              label={t.day.refresh}
              disabled={busy}
              onPress={() => {
                setError('');
                void load(failed);
              }}
            />
          ) : null}
          {settings === null ? (
            !failed.length && !error ? (
              <Text role="status" style={styles.muted}>
                {t.loading}
              </Text>
            ) : null
          ) : (
            <>
              <Card>
                <Text role="status" style={styles.name}>
                  {settings.enabled ? g.on : g.off}
                </Text>
                {askOff ? (
                  <View role="group" accessibilityLabel={g.offAsk} style={{ gap: 8 }}>
                    <Text style={styles.text}>{g.offAsk}</Text>
                    <View style={styles.row}>
                      <Button label={g.offYes} busy={busy} onPress={() => switchTo(false)} />
                      <Button
                        kind="secondary"
                        disabled={busy}
                        label={g.no}
                        onPress={() => setAskOff(false)}
                      />
                    </View>
                  </View>
                ) : settings.enabled ? (
                  <Button
                    kind="secondary"
                    disabled={busy}
                    label={g.turnOff}
                    onPress={() => setAskOff(true)}
                  />
                ) : (
                  <Button label={g.turnOn} busy={busy} onPress={() => switchTo(true)} />
                )}
                {showHint ? <Text style={styles.muted}>{g.hint}</Text> : null}
                {settings.enabled && !form ? (
                  <>
                    <Text style={styles.label}>{g.rules}</Text>
                    {rules.length === 0 ? (
                      <Text style={styles.muted}>{g.noRules}</Text>
                    ) : (
                      rules.map((line) => (
                        <Text key={line} style={styles.text}>
                          {`• ${line}`}
                        </Text>
                      ))
                    )}
                    <Text style={styles.text}>{actionLine(settings.action, t)}</Text>
                  </>
                ) : null}
                {!form ? (
                  <Button
                    kind="secondary"
                    disabled={busy}
                    label={g.rulesChange}
                    onPress={() => {
                      setServerProblems([]);
                      setRulesError('');
                      setAttemptedSave(false);
                      setEdits({});
                      setInfo('');
                      setError('');
                    }}
                  />
                ) : null}
              </Card>

              {form ? (
                <FormCard>
                  <Text style={styles.label}>{g.rules}</Text>
                  <Toggle
                    disabled={busy}
                    label={g.changesOn}
                    on={form.changesOn}
                    onPress={() => changeRule('changesOn', !form.changesOn)}
                  />
                  {form.changesOn ? (
                    <View style={styles.pair}>
                      <Field
                        disabled={busy}
                        paired
                        label={g.changes}
                        value={form.changes}
                        error={hasProblem('changes') ? g.problem.changes : undefined}
                        onChange={(value) => changeRule('changes', value)}
                      />
                      <Field
                        disabled={busy}
                        paired
                        label={g.windowDays}
                        value={form.windowDays}
                        error={hasProblem('windowDays') ? g.problem.windowDays : undefined}
                        onChange={(value) => changeRule('windowDays', value)}
                      />
                    </View>
                  ) : null}
                  <Toggle
                    disabled={busy}
                    label={g.lateOn}
                    on={form.lateOn}
                    onPress={() => changeRule('lateOn', !form.lateOn)}
                  />
                  {form.lateOn ? (
                    <Field
                      disabled={busy}
                      label={g.lateMinutes}
                      value={form.lateMinutes}
                      error={hasProblem('lateMinutes') ? g.problem.lateMinutes : undefined}
                      onChange={(value) => changeRule('lateMinutes', value)}
                    />
                  ) : null}
                  <Toggle
                    disabled={busy}
                    label={g.noShowsOn}
                    on={form.noShowsOn}
                    onPress={() => changeRule('noShowsOn', !form.noShowsOn)}
                  />
                  {form.noShowsOn ? (
                    <Field
                      disabled={busy}
                      label={g.noShows}
                      value={form.noShows}
                      error={hasProblem('noShows') ? g.problem.noShows : undefined}
                      onChange={(value) => changeRule('noShows', value)}
                    />
                  ) : null}
                  {hasProblem('needRule') ? <ErrorText>! {g.problem.needRule}</ErrorText> : null}
                  <Text style={styles.label}>{g.actionLabel}</Text>
                  <View role="radiogroup" accessibilityLabel={g.actionLabel} style={{ gap: 8 }}>
                    {GUARD_ACTIONS.map((action) => (
                      <Pressable
                        accessibilityLabel={g.actions[action]}
                        disabled={busy}
                        key={action}
                        role="radio"
                        aria-checked={form.action === action}
                        accessibilityState={{ checked: form.action === action, disabled: busy }}
                        onPress={() => changeRule('action', action)}
                        style={[styles.choice, form.action === action && styles.choiceOn]}
                      >
                        <Text
                          style={[
                            styles.text,
                            form.action === action && { color: colors.onAccent },
                          ]}
                        >
                          {g.actions[action]}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  {rulesError ? (
                    <Text
                      style={{ color: colors.danger, fontSize: 15 }}
                      role={t.error.network.endsWith(rulesError) ? undefined : 'alert'}
                    >
                      {rulesError}
                    </Text>
                  ) : null}
                  {dirty ? (
                    <FormButton
                      label={g.rulesSave}
                      busy={busy}
                      onPress={async () => {
                        await saveRules();
                      }}
                    />
                  ) : (
                    <Button
                      kind="secondary"
                      disabled={busy}
                      label={g.cancel}
                      onPress={closeRules}
                    />
                  )}
                  {check.sheet}
                </FormCard>
              ) : null}
            </>
          )}
          {settings || marked ? (
            <Text style={styles.section} role="heading">
              {g.clients}
            </Text>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        marked ? (
          <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
            {settings?.enabled === false ? g.offList : g.none}
          </Text>
        ) : undefined
      }
      renderItem={({ item: client }) => (
        <Card>
          <ClientDetails client={client} currency={marked!.currency} locale={props.locale} t={t} />
          {releaseId === client.customerId ? (
            <ReleaseForm
              currency={marked!.currency}
              draftKey={`${draftKey}.client.${client.customerId}.note`}
              label={fill(g.releaseOne, { name: client.name })}
              tooLong={t.messages.badText}
              error={releaseError}
              clearError={() => setReleaseError(null)}
              g={g}
              busy={busy}
              onRelease={(note, clearNote) => release(client.customerId, note, clearNote)}
              onCancel={() => {
                setReleaseError(null);
                setReleaseId(null);
              }}
            />
          ) : (
            <ReleaseButton client={client} busy={busy} g={g} onOpen={openRelease} />
          )}
        </Card>
      )}
    />
  );
}

const ReleaseButton = memo(function ReleaseButton({
  client,
  busy,
  g,
  onOpen,
}: {
  client: MarkedClient;
  busy: boolean;
  g: Dictionary['guard'];
  onOpen: (id: string) => void;
}) {
  return (
    <Button
      kind="link"
      disabled={busy}
      label={g.release}
      a11yLabel={fill(g.releaseOne, { name: client.name })}
      onPress={() => onOpen(client.customerId)}
    />
  );
});

function ReleaseForm(props: {
  currency: string;
  tooLong: string;
  error: ReleaseError | null;
  clearError: () => void;
  draftKey: string;
  label: string;
  g: Dictionary['guard'];
  busy: boolean;
  onRelease: (note: string, clearNote: () => void) => void;
  onCancel: () => void;
}) {
  const { g, busy } = props;
  const noteLabel = fill(g.note, { currency: currencySign(props.currency) });
  const [note, setNote] = useFormDraft(props.draftKey, '');
  const errorId = useId();
  const invalid = note.trim().length > 500;
  const message = invalid ? props.tooLong : props.error?.note ? props.error.message : undefined;
  return (
    <FormView role="group" accessibilityLabel={props.label} style={{ gap: 8 }}>
      <Text style={styles.text}>{g.releaseAsk}</Text>
      <FormGroup>
        <TextInput
          accessibilityLabel={noteLabel}
          editable={!busy}
          aria-invalid={!!message}
          aria-describedby={message ? errorId : undefined}
          accessibilityHint={message || undefined}
          multiline
          placeholder={noteLabel}
          placeholderTextColor={colors.placeholder}
          value={note}
          onChangeText={(value) => {
            setNote(value);
            props.clearError();
          }}
          style={[
            styles.input,
            { minHeight: 80, maxHeight: 144, textAlignVertical: 'top' },
            !!message && styles.invalid,
          ]}
        />
        {!!message && (
          <View nativeID={errorId}>
            <ErrorText>! {message}</ErrorText>
          </View>
        )}
      </FormGroup>
      {props.error && !props.error.note && <ErrorText>{props.error.message}</ErrorText>}
      <View style={styles.row}>
        <FormButton
          disabled={invalid}
          label={g.releaseYes}
          busy={busy}
          onPress={() => props.onRelease(note, () => setNote(''))}
        />
        <Button
          kind="secondary"
          disabled={busy}
          label={g.no}
          onPress={() => {
            setNote('');
            props.onCancel();
          }}
        />
      </View>
    </FormView>
  );
}

const ClientDetails = memo(function ClientDetails({
  client,
  currency,
  t,
  locale,
}: {
  client: MarkedClient;
  currency: string;
  t: Dictionary;
  locale: Locale;
}) {
  return (
    <>
      <Text style={styles.name}>{client.name}</Text>
      <Text style={styles.muted}>{clientReasons(client, currency, t, locale)}</Text>
    </>
  );
});

function Toggle(props: { disabled: boolean; label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      disabled={props.disabled}
      role="checkbox"
      aria-checked={props.on}
      accessibilityState={{ checked: props.on, disabled: props.disabled }}
      onPress={props.onPress}
      style={styles.toggle}
    >
      <View aria-hidden style={[styles.box, props.on && styles.boxOn]}>
        {props.on ? <Text style={{ color: colors.onAccent, fontWeight: '700' }}>✓</Text> : null}
      </View>
      <Text style={[styles.text, styles.toggleLabel]}>{props.label}</Text>
    </Pressable>
  );
}

function Field(props: {
  disabled: boolean;
  label: string;
  value: string;
  paired?: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  const errorId = useId();
  return (
    <FormGroup style={[styles.field, props.paired && styles.pairedField]}>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput
        accessibilityLabel={props.label}
        aria-required
        editable={!props.disabled}
        accessibilityHint={props.error}
        aria-invalid={Boolean(props.error)}
        aria-describedby={props.error ? errorId : undefined}
        value={props.value}
        onChangeText={props.onChange}
        keyboardType="number-pad"
        style={[styles.input, props.error && styles.invalid]}
      />
      {props.error ? (
        <View nativeID={errorId}>
          <ErrorText>! {props.error}</ErrorText>
        </View>
      ) : null}
    </FormGroup>
  );
}

const gaps = listGap(12);

const styles = themedStyles(() => ({
  pair: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  field: { gap: 4, minWidth: 0 },
  pairedField: { flexBasis: 140, flexGrow: 1, maxWidth: '100%' },
  toggleLabel: { flexShrink: 1 },
  toggle: {
    minHeight: 44,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    paddingVertical: 6,
  },
  box: {
    minWidth: 24,
    minHeight: 24,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  choice: {
    maxWidth: '100%',
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: colors.card,
  },
  choiceOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  header: { gap: 12 },
  screen: { padding: 20 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  name: { fontSize: 17, fontWeight: '600', color: colors.ink },
  section: { fontSize: 20, fontWeight: '700', color: colors.ink, marginTop: 12 },
  text: { fontSize: 15, color: colors.ink },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  muted: { color: colors.muted, fontSize: 15 },
  info: { color: colors.success, fontSize: 15 },
  invalid: { borderColor: colors.danger },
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
}));
