import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import { clockText } from '../american';
import { ApiError, type BusinessApi, type DailyReportSection, type Locale } from '../api';
import { TimeWheels } from '../CalendarTimePicker';
import {
  changedSettings,
  dailySections,
  toggleSection,
  validDailySettings,
  type DailyEdits,
  type Recipient,
} from '../dailyReport';
import type { DailyReportSettings } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { screenRead } from '../network';
import { themedStyles } from '../theme';
import { Button, Card, colors, ErrorText, Heading, Pressable, switchTouchTarget } from '../ui';
import { dailyReportWords } from './dailyReportWords';
import { dayReportWords } from './dayReportWords';
import { LoadingSkeleton, withNetworkTimeout } from './HistoryScreen';
import { BottomSheet, SaveBar, useBackButton, useLeaveCheck } from './SaveBar';
import type { SalonChoice } from './SalonsScreen';
import { alertSettingsWords } from './staffAlertSettingsWords';

type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  backLabel: string;
  onBack: () => void;
};

const noEdits: DailyEdits = {};
const noGrants: Record<string, boolean> = {};

/** Where the time starts when the person wants an hour of their own. */
const FIRST_TIME = '21:00';

async function readSettings(
  api: BusinessApi,
  salon: SalonChoice,
  membershipId?: string,
  signal?: AbortSignal,
) {
  const settings = await withNetworkTimeout(
    api.dailyReportSettings(salon.orgId, salon.locationId, membershipId, signal),
    signal,
  );
  if (!validDailySettings(settings)) throw new Error('Invalid daily report settings');
  return settings;
}

/** The owner shares the report with people who may see reports anyway. */
async function readRecipients(
  api: BusinessApi,
  salon: SalonChoice,
  signal: AbortSignal,
): Promise<Recipient[]> {
  if (salon.role !== 'owner') return [];
  const members = await withNetworkTimeout(api.members(salon.orgId), signal);
  return Promise.all(
    members
      .filter(
        (m) =>
          m.role !== 'owner' &&
          m.status === 'active' &&
          m.permissions.viewReports &&
          (m.role === 'manager' || m.locationIds.includes(salon.locationId)),
      )
      .map(async (m) => ({
        id: m.membershipId,
        name: m.user.name || m.user.email,
        settings: await readSettings(api, salon, m.membershipId, signal),
      })),
  );
}

/** "Raport dnia": when it comes, where and what is in it. Everyone sets their own. */
export function DailyReportSettingsScreen(props: Props) {
  const { api, t, locale, salon, onBack } = props;
  const w = dailyReportWords[locale];
  const [saved, setSaved] = useState<DailyReportSettings | null>(null);
  const [people, setPeople] = useState<Recipient[]>([]);
  const [edits, setEdits] = useState(noEdits);
  const [grants, setGrants] = useState(noGrants);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'when' | 'where' | null>(null);

  useEffect(() => {
    const controller = screenRead(() => setAttempt((n) => n + 1));
    setFailure(null);
    Promise.all([
      readSettings(api, salon, undefined, controller.signal),
      readRecipients(api, salon, controller.signal),
    ]).then(
      ([settings, recipients]) => {
        if (controller.signal.aborted) return;
        setSaved(settings);
        setPeople(recipients);
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setFailure({ cause });
      },
    );
    return () => controller.abort();
  }, [api, salon, attempt]);

  const own = saved ? changedSettings(saved, edits) : noEdits;
  const shared = people.filter(
    ({ id, settings }) => (grants[id] ?? settings.granted) !== settings.granted,
  );
  const ownChanged = Object.keys(own).length > 0;
  const dirty = ownChanged || shared.length > 0;

  function edit(change: DailyEdits) {
    setEdits((current) => ({ ...current, ...change }));
    setError('');
    setInfo('');
  }

  async function save(): Promise<boolean> {
    if (!saved || busy) return false;
    setBusy(true);
    setError('');
    setInfo('');
    try {
      if (ownChanged) {
        const next = await withNetworkTimeout(
          api.saveDailyReportSettings(salon.orgId, salon.locationId, {
            ...own,
            version: saved.version,
          }),
        );
        if (!validDailySettings(next)) throw new Error('Invalid daily report settings');
        setSaved(next);
        setEdits(noEdits);
      }
      for (const { id, settings } of shared) {
        const granted = !settings.granted;
        const next = await withNetworkTimeout(
          api.saveDailyReportSettings(
            salon.orgId,
            salon.locationId,
            // Sharing it switches it on at once; the person can switch it off for themselves.
            { version: settings.version, granted, ...(granted && { enabled: true }) },
            id,
          ),
        );
        if (!validDailySettings(next)) throw new Error('Invalid daily report settings');
        setPeople((list) => list.map((p) => (p.id === id ? { ...p, settings: next } : p)));
      }
      setGrants(noGrants);
      setInfo(t.salon.saved);
      return true;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        // Show what is saved now; the person's own changes stay on top of it.
        setError(alertSettingsWords[locale].conflict);
        setAttempt((n) => n + 1);
      } else setError(errorText(cause, t) || t.error.network);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const check = useLeaveCheck({
    t,
    dirty,
    what: w.changed,
    busy,
    save,
    discard: () => {
      setEdits(noEdits);
      setGrants(noGrants);
    },
  });
  const back = () => check.leave(onBack);
  useBackButton(back);

  const form = saved && { ...saved, ...edits };
  const denied = failure?.cause instanceof ApiError && failure.cause.status === 403;
  const names: Record<DailyReportSection, string> = {
    money: w.moneyPlan,
    visits: w.visitsNoShows,
    products: dayReportWords[locale].products,
    unclosed: w.unclosedShort,
    till: w.tillShort,
    tomorrow: w.tomorrow,
  };
  const close = () => setSheet(null);

  return (
    <View style={s.screen} testID="daily-report-settings">
      <ScrollView contentContainerStyle={s.content}>
        <View style={s.back}>
          <Button kind="link" label={`‹ ${props.backLabel}`} disabled={busy} onPress={back} />
        </View>
        <Heading>{w.title}</Heading>
        {info ? (
          <Text role="status" style={s.label}>
            {info}
          </Text>
        ) : null}
        {form ? (
          <>
            {failure ? (
              <>
                <ErrorText>{errorText(failure.cause, t) || t.error.network}</ErrorText>
                <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
              </>
            ) : null}
            <Card>
              <View>
                <Toggle
                  first
                  label={w.title}
                  value={form.enabled}
                  disabled={busy}
                  onChange={(enabled) => edit({ enabled })}
                />
                <Choice
                  label={w.when}
                  hint={form.sendTime ? undefined : w.afterClose}
                  value={form.sendTime ? clockText(form.sendTime) : '+30 min'}
                  spoken={form.sendTime ? clockText(form.sendTime) : w.halfHour}
                  disabled={busy}
                  onPress={() => setSheet('when')}
                />
                <Choice
                  label={w.where}
                  value={form.email ? w.phoneMail : w.phone}
                  disabled={busy}
                  onPress={() => setSheet('where')}
                />
              </View>
            </Card>
            <Title>{w.show}</Title>
            <Card>
              <View>
                {dailySections.map((key, i) => (
                  <Toggle
                    key={key}
                    first={i === 0}
                    label={names[key]}
                    value={form.sections.includes(key)}
                    disabled={busy}
                    onChange={() => {
                      const sections = toggleSection(form.sections, key);
                      if (sections) edit({ sections });
                      else setError(w.keepOne);
                    }}
                  />
                ))}
              </View>
            </Card>
            {error && !dirty ? <ErrorText>{error}</ErrorText> : null}
            <Text style={s.hint}>{w.lock}</Text>
            <Text style={s.hint}>{w.replaces}</Text>
            {people.length ? (
              <>
                <Title>{w.who}</Title>
                <Card>
                  <View>
                    {people.map(({ id, name, settings }, i) => (
                      <Toggle
                        key={id}
                        first={i === 0}
                        label={name}
                        value={grants[id] ?? settings.granted}
                        disabled={busy}
                        onChange={(granted) => {
                          setGrants((current) => ({ ...current, [id]: granted }));
                          setError('');
                          setInfo('');
                        }}
                      />
                    ))}
                  </View>
                </Card>
                <Text style={s.hint}>{w.whoHint}</Text>
              </>
            ) : null}
          </>
        ) : denied ? (
          <Text role="status" style={s.hint}>
            {w.noAccess}
          </Text>
        ) : failure ? (
          <>
            <ErrorText>{errorText(failure.cause, t) || t.error.network}</ErrorText>
            <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
          </>
        ) : (
          <LoadingSkeleton label={t.loading} />
        )}
      </ScrollView>
      {dirty ? <SaveBar label={t.settings.save} busy={busy} error={error} onSave={save} /> : null}
      {form && sheet === 'when' ? (
        <BottomSheet title={w.when} closeLabel={t.settings.close} onClose={close}>
          <View accessibilityRole="radiogroup" accessibilityLabel={w.when}>
            <Option
              label={w.halfHour}
              checked={!form.sendTime}
              onPress={() => edit({ sendTime: null })}
            />
            <Option
              line
              label={w.chosen}
              checked={!!form.sendTime}
              onPress={() => edit({ sendTime: form.sendTime ?? FIRST_TIME })}
            />
          </View>
          {form.sendTime ? (
            <TimeWheels
              value={form.sendTime}
              step={15}
              label={w.when}
              onChange={(sendTime) => edit({ sendTime })}
              t={t}
            />
          ) : null}
        </BottomSheet>
      ) : null}
      {form && sheet === 'where' ? (
        <BottomSheet title={w.where} closeLabel={t.settings.close} onClose={close}>
          <View accessibilityRole="radiogroup" accessibilityLabel={w.where}>
            <Option
              label={w.phone}
              checked={!form.email}
              onPress={() => {
                edit({ email: false });
                close();
              }}
            />
            <Option
              line
              label={w.phoneMail}
              checked={form.email}
              onPress={() => {
                edit({ email: true });
                close();
              }}
            />
          </View>
        </BottomSheet>
      ) : null}
      {check.sheet}
    </View>
  );
}

const Title = ({ children }: { children: ReactNode }) => (
  <Text role="heading" aria-level={2} style={s.title}>
    {children}
  </Text>
);

function Toggle(props: {
  label: string;
  value: boolean;
  first?: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <View style={[s.row, !props.first && s.line]}>
      <Text aria-hidden style={[s.label, s.words]}>
        {props.label}
      </Text>
      <Switch
        style={switchTouchTarget}
        accessibilityLabel={props.label}
        value={props.value}
        disabled={props.disabled}
        onValueChange={props.onChange}
        trackColor={{ true: colors.accent, false: colors.line }}
      />
    </View>
  );
}

function Choice(props: {
  label: string;
  hint?: string;
  value: string;
  spoken?: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.label}: ${props.spoken ?? props.value}`}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[s.row, s.wrap, s.line]}
    >
      <View style={s.choice}>
        <Text style={s.label}>{props.label}</Text>
        {props.hint ? <Text style={s.hint}>{props.hint}</Text> : null}
      </View>
      <Text style={[s.label, s.value]}>{props.value} ›</Text>
    </Pressable>
  );
}

function Option(props: { label: string; checked: boolean; line?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      aria-checked={props.checked}
      accessibilityState={{ checked: props.checked }}
      onPress={props.onPress}
      style={[s.row, props.line && s.line]}
    >
      <Text style={[s.label, s.words]}>{props.label}</Text>
      <View aria-hidden style={[s.radio, props.checked && s.on]}>
        {props.checked ? <View style={s.dot} /> : null}
      </View>
    </Pressable>
  );
}

const s = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 12 },
  back: { flexDirection: 'row' },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    rowGap: 4,
    minHeight: 52,
    paddingVertical: 8,
  },
  wrap: { flexWrap: 'wrap' },
  line: { borderTopWidth: 1, borderColor: colors.line },
  words: { flex: 1, minWidth: 0 },
  choice: { flexGrow: 1, flexShrink: 1, gap: 2 },
  label: { fontSize: 16, fontWeight: '700', color: colors.ink },
  value: { flexShrink: 1 },
  hint: { fontSize: 14, color: colors.muted },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  on: { borderColor: colors.accent, backgroundColor: colors.accent },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.card },
}));
