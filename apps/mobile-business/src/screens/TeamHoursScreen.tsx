import { withNetworkTimeout } from './HistoryScreen';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type StaffList } from '../api';
import { errorText } from '../errors';
import { StaffDragHandle } from './StaffDragHandle';
import { OfflineError } from '../network';
import { dragWords, saveStaffOrder } from '../staffDrag';
import { type Dictionary } from '../i18n';
import { nextSortOrder, teamForProfiles } from '../staffProfile';
import { canMoveSpecialist, uncertainWrite } from '../team';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { ScheduleScreen } from './ScheduleScreen';
import type { MyRights } from '../newVisit';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

function checkedStaff(rows: StaffList): StaffList {
  const ids = new Set<string>();
  if (!Array.isArray(rows)) throw new OfflineError();
  for (const row of rows) {
    if (
      typeof row?.id !== 'string' ||
      !row.id.trim() ||
      ids.has(row.id) ||
      typeof row.displayName !== 'string' ||
      !row.displayName.trim() ||
      typeof row.active !== 'boolean' ||
      !Number.isFinite(row.sortOrder)
    )
      throw new OfflineError();
    ids.add(row.id);
  }
  return rows;
}

// Invalid JSON after a successful write and gateway timeouts also need verification.
async function staffWrite<T>(request: Promise<T>) {
  try {
    return await withNetworkTimeout(request);
  } catch (e) {
    if (
      e instanceof ApiError &&
      (e.status < 300 || e.status === 408 || e.status === 502 || e.status === 504)
    )
      throw new OfflineError();
    throw e;
  }
}

/**
 * Task 95: "Grafik zespołu" — owner or manager: the salon's specialists → one of them →
 * their profile (task 326–327), weekly hours and time off (ScheduleScreen; the server checks the
 * rights). Task 326: specialists who do not take clients stay on the list (marked), so they can
 * be switched back on. Task 328: "+ Dodaj specjalistę" — a profile without an account. Task 329:
 * dragging puts the specialists in the order clients see them.
 */
export function TeamHoursScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  today: string;
  mineId?: string | null;
  rights?: MyRights | null;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const s = t.schedule;
  const p = t.staffProfile;
  const [team, setTeam] = useState<StaffList | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');
  const [info, setInfo] = useState('');
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ id: string; name: string; notice?: string } | null>(null);
  /** Task 328: the name typed for a new specialist (null = the form is closed). */
  const [newName, setNewName, resetNewName] = useFormDraft<string | null>(
    'teamHours.newName',
    null,
  );

  const [pending, setPending] = useFormDraft<{ name: string; ids: string[] } | null>(
    'teamHours.pending',
    null,
  );

  const mounted = useRef(true);
  /** Task 372: only the latest read is shown — an older answer arriving later is dropped. */
  const reads = useRef(0);
  const freshUntil = useRef(0);
  const readStaff = useCallback(
    () => withNetworkTimeout(api.staff(salon.orgId, salon.locationId)).then(checkedStaff),
    [api, salon],
  );
  const load = useCallback(async () => {
    const n = ++reads.current;
    freshUntil.current = Infinity; // Back can reuse an in-flight profile refresh.
    setLoadError('');
    try {
      const staff = await readStaff();
      if (n === reads.current) {
        freshUntil.current = Date.now() + 60_000;
        setTeam(teamForProfiles(staff));
      }
    } catch (e) {
      if (n === reads.current) {
        freshUntil.current = 0;
        setLoadError(errorText(e, t) || t.error.network);
      }
    }
  }, [readStaff, t]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      reads.current++;
    };
  }, [load]);

  // Android "back" goes to the day, unless a specialist's schedule is open (it handles it).
  useEffect(() => {
    if (open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, open]);

  const words = dragWords[props.locale];
  const layouts = useRef(new Map<string, { y: number; height: number }>());
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number; shift: number } | null>(
    null,
  );
  const target = useRef(0);

  function preview(rows: StaffList, from: number, dy: number) {
    const row = rows[from]!;
    const origin = layouts.current.get(row.id);
    if (!origin) return;
    const center = origin.y + origin.height / 2 + dy;
    let to = from;
    rows.forEach((other, i) => {
      const box = layouts.current.get(other.id);
      if (!box || other.active !== row.active) return;
      const middle = box.y + box.height / 2;
      if (i < from && center < middle) to = Math.min(to, i);
      if (i > from && center > middle) to = Math.max(to, i);
    });
    target.current = to;
    const shift = origin.height + 10;
    setDrag((previous) =>
      previous?.from === from &&
      previous.to === to &&
      previous.dy === dy &&
      previous.shift === shift
        ? previous
        : { from, to, dy, shift },
    );
  }

  async function move(index: number, to: number) {
    if (!team || writing.current || index === to) return;
    reads.current++;
    freshUntil.current = 0;
    writing.current = true;
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await saveStaffOrder(
        team,
        index,
        to,
        setTeam,
        (ids) =>
          staffWrite(api.reorderStaff(salon.orgId, salon.locationId, ids)).then(checkedStaff),
        readStaff,
      );
      setInfo(p.orderSaved);
    } catch (e) {
      setError(errorText(e, t) || t.error.network);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function create() {
    if (!team || newName === null || writing.current) return;
    const displayName = newName.trim();
    setNameError('');
    setError('');
    setInfo('');
    if (!displayName) {
      setNameError(p.noName);
      return;
    }
    writing.current = true;
    setBusy(true);
    let submitted = false;
    try {
      let roster = team;
      if (pending) {
        roster = await readStaff();
        if (!mounted.current) return;
        setTeam(teamForProfiles(roster));
        const added = roster.filter(
          (person) =>
            !pending.ids.includes(person.id) && person.displayName.trim() === pending.name,
        );
        if (added.length) {
          if (added.length !== 1 || displayName !== pending.name) {
            setError(t.rights.changedMeanwhile);
            return;
          }
          resetNewName();
          setPending(null);
          setOpen({ id: added[0]!.id, name: added[0]!.displayName, notice: p.created });
          return;
        }
      }
      const services = await withNetworkTimeout(api.services(salon.orgId, salon.locationId));
      if (!mounted.current) return;
      if (
        !Array.isArray(services) ||
        services.some(
          (service) =>
            typeof service?.active !== 'boolean' ||
            typeof service.id !== 'string' ||
            !service.id.trim(),
        )
      )
        throw new OfflineError();
      setPending({ name: displayName, ids: roster.map((person) => person.id) });
      freshUntil.current = 0;
      submitted = true;
      const created = await staffWrite(
        api.createStaff(salon.orgId, salon.locationId, {
          displayName,
          sortOrder: nextSortOrder(roster),
          serviceIds: services.filter((x) => x.active).map((x) => x.id),
        }),
      );
      if (!mounted.current) return;
      checkedStaff([created]);
      setPending(null);
      resetNewName();
      // Straight to their page: the working hours come next.
      setOpen({ id: created.id, name: created.displayName, notice: p.created });
    } catch (e) {
      if (!mounted.current) return;
      if (submitted && !uncertainWrite(e)) setPending(null);
      if (e instanceof ApiError && e.details.some(({ path }) => path === 'displayName')) {
        setNameError(t.error.generic);
      } else setError(errorText(e, t) || t.error.network);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  if (open) {
    return (
      <ScheduleScreen
        rights={props.rights}
        mineId={props.mineId}
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        manageTeam
        staffId={open.id}
        ownProfile={open.id === props.mineId}
        staffName={open.name}
        notice={open.notice}
        onRenamed={(name) => {
          // A version conflict may reveal a rename without a successful local save.
          freshUntil.current = 0;
          setOpen((current) => (current?.id === open.id ? { ...current, name } : current));
        }}
        // Task 372: "‹ Wróć" pressed while the profile was still saving must not leave the old list.
        onSaved={() => void load()}
        today={props.today}
        onBack={() => {
          setOpen(null);
          setInfo('');
          if (Date.now() >= freshUntil.current) void load();
        }}
      />
    );
  }

  return (
    <ScrollView
      scrollEnabled={!drag}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.row}>
        <Button kind="link" label={s.back} onPress={onBack} />
      </View>
      <Heading>{s.teamTitle}</Heading>
      <Text style={styles.muted}>{team && team.length > 1 ? words.hint : s.teamHint}</Text>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {loadError ? <ErrorText>{loadError}</ErrorText> : null}
      {loadError || error === t.error.network ? (
        <Button
          kind="secondary"
          label={t.day.refresh}
          disabled={busy}
          onPress={() => {
            setError('');
            void load();
          }}
        />
      ) : null}
      {info ? (
        <Text role="status" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {!team ? (
        !loadError ? (
          <Text style={styles.muted}>{t.loading}</Text>
        ) : null
      ) : team.length === 0 ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
          {s.noStaff}
        </Text>
      ) : (
        <>
          {team.map((member, i) => {
            const actions = [];
            if (canMoveSpecialist(team, i, -1)) actions.push({ name: 'moveUp', label: words.up });
            if (canMoveSpecialist(team, i, 1))
              actions.push({ name: 'moveDown', label: words.down });
            const openProfile = () => setOpen({ id: member.id, name: member.displayName });
            const active = drag?.from === i;
            let translateY = 0;
            if (drag) {
              if (active) translateY = drag.dy;
              else if (i > drag.from && i <= drag.to) translateY = -drag.shift;
              else if (i < drag.from && i >= drag.to) translateY = drag.shift;
            }
            return (
              <View
                key={member.id}
                onLayout={(e) => layouts.current.set(member.id, e.nativeEvent.layout)}
                style={[
                  styles.line,
                  { transform: [{ translateY }] },
                  active && { zIndex: 1, borderColor: colors.accent },
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={member.displayName}
                  accessibilityHint={member.active ? undefined : p.inactive}
                  accessibilityActions={actions}
                  onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                    if (actionName === 'moveUp') void move(i, i - 1);
                    if (actionName === 'moveDown') void move(i, i + 1);
                    if (actionName === 'activate') openProfile();
                  }}
                  disabled={busy}
                  onPress={openProfile}
                  style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}
                >
                  <Text style={[styles.name, !member.active && { color: colors.muted }]}>
                    {member.displayName}
                  </Text>
                  {!member.active ? <Text style={styles.small}>{p.inactive}</Text> : null}
                </Pressable>
                {actions.length ? (
                  <View
                    pointerEvents={busy ? 'none' : 'auto'}
                    style={{ alignSelf: 'stretch', flexDirection: 'row' }}
                  >
                    <StaffDragHandle
                      active={active}
                      onTap={openProfile}
                      onDrag={(dy) => preview(team, i, dy)}
                      onEnd={(cancelled) => {
                        setDrag(null);
                        if (!cancelled) void move(i, target.current);
                      }}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </>
      )}
      {team && newName === null ? (
        <Button
          kind="secondary"
          label={p.add}
          onPress={() => {
            setInfo('');
            setError('');
            setNameError('');
            setNewName('');
          }}
        />
      ) : null}
      {team && newName !== null ? (
        <Card>
          <Text style={styles.label}>{p.newName}</Text>
          <FormField
            error={nameError}
            accessibilityLabel={p.newName}
            value={newName}
            maxLength={80}
            autoFocus
            editable={!busy}
            onChangeText={(value) => {
              setNewName(value);
              setNameError('');
            }}
            style={styles.input}
          />
          <Text style={styles.small}>{p.newHint}</Text>
          <View style={styles.row}>
            <Button label={p.create} busy={busy} onPress={create} />
            <Button
              kind="link"
              label={p.cancel}
              disabled={busy}
              onPress={() => {
                setNewName(null);
                setError('');
                if (pending) {
                  setPending(null);
                  void load();
                }
              }}
            />
          </View>
        </Card>
      ) : null}
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 10 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  line: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
  },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  info: { color: colors.ink, fontSize: 15 },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    letterSpacing: 1,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
    marginBottom: 6,
  },
  option: {
    minWidth: 0,
    minHeight: 44,
    flex: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink },
}));
