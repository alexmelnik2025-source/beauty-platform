import { screenRead } from '../network';
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type SalonWaitlist } from '../api';
import { todayIn } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText } from '../ui';
import { removeWaitingEntry, waitlistOfDay, waitlistStatus, type WaitlistEntry } from '../waitlist';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';

const waitlistCache = new SalonReadCache<SalonWaitlist>();

function checkedWaitlist(list: SalonWaitlist) {
  if (!Array.isArray(list?.items)) throw new ApiError(200, 'Missing waitlist entries');
  return list;
}

export interface DayWaitlistProps {
  renderSummary?: (count: number | null, details: ReactNode) => ReactNode;
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  date: string;
  today: string;
  timeZone: string;
  /** Changes when the day is read again (pull to refresh, every 30 s, after a new visit). */
  reload: number;
  onBook: (entry: WaitlistEntry) => void;
}

/**
 * Task 94: "Lista oczekujących" under the day's visits — clients who want a time on this
 * (full) day, with their contacts, for owners and managers (the server checks it too).
 * "+ Nowa wizyta" opens the new-visit form filled in for the client; "Usuń z listy" removes
 * them without a message. Past days have no waiting list.
 */
export function WaitlistSection(props: DayWaitlistProps) {
  if (props.salon.role === 'staff') return null;
  const key = JSON.stringify([
    props.salon.orgId,
    props.salon.locationId,
    salonSelectionKey(props.salon),
    props.date,
    props.date < props.today,
  ]);
  return <DayWaitlist key={key} {...props} />;
}

function DayWaitlist(props: DayWaitlistProps) {
  const { api, t, salon, date } = props;
  const w = t.waitlist;
  const [entries, setEntries] = useState<WaitlistEntry[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ removed: string } | 'changed' | null>(null);
  const info =
    notice === 'changed'
      ? t.clients.bonus.changed
      : notice
        ? fill(w.removed, { name: notice.removed })
        : '';
  const [error, setError] = useState<{ id: string; cause: unknown } | null>(null);
  const [readFailure, setReadFailure] = useState<{ cause: unknown } | null>(null);
  const readError = readFailure ? errorText(readFailure.cause, t) : '';
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retryRead = useCallback(() => {
    setRetrying(true);
    setAttempt((n) => n + 1);
  }, []);
  const past = date < props.today;
  const cacheKey = JSON.stringify([salonSelectionKey(salon), date, props.reload]);

  const { orgId, locationId } = salon;
  const scope = useRef<AbortController | null>(null);
  const pending = useRef<Promise<SalonWaitlist> | null>(null);
  useEffect(() => {
    const controller = screenRead(retryRead);
    scope.current = controller;
    return () => {
      scope.current?.abort();
      submitting.current = false;
      pending.current = null;
    };
  }, [api, orgId, locationId, date, past, retryRead]);

  const clearDeniedList = useCallback(
    (cause: unknown) => {
      if (!(cause instanceof ApiError) || (cause.status !== 401 && cause.status !== 403))
        return false;
      // A removal started under the old grant may finish after the denial or a retry.
      scope.current?.abort();
      scope.current = screenRead(retryRead);
      submitting.current = false;
      setBusy(null);
      setRetrying(false);
      waitlistCache.clear(salon);
      pending.current = null;
      setEntries(null);
      setConfirm(null);
      setNotice(null);
      setError(null);
      setReadFailure({ cause });
      return true;
    },
    [salon, retryRead],
  );

  useEffect(() => {
    if (past) return;
    let active = true;
    // Calendar refreshes may overlap on a slow connection. Share the current day's read.
    const request =
      pending.current ??
      waitlistCache.read(
        salon,
        () => api.waitlist(orgId, locationId, date, scope.current?.signal).then(checkedWaitlist),
        cacheKey,
        scope.current?.signal,
      );
    pending.current = request;
    request.then(
      (list) => {
        if (!active || pending.current !== request) return;
        pending.current = null;
        setRetrying(false);
        setReadFailure(null);
        const next = waitlistOfDay(list, date);
        setEntries((previous) => (previous?.length === 0 && !next.length ? previous : next));
      },
      (cause: unknown) => {
        if (!active || pending.current !== request) return;
        pending.current = null;
        setRetrying(false);
        if (!clearDeniedList(cause)) setReadFailure({ cause });
      },
    );
    return () => {
      active = false;
    };
  }, [api, salon, orgId, locationId, date, past, cacheKey, attempt, clearDeniedList]);

  async function actOnEntry(entry: WaitlistEntry, action: 'book' | 'remove') {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted || submitting.current) return;
    submitting.current = true;
    setBusy(entry.id);
    setError(null);
    setNotice(null);
    try {
      if (action === 'book') {
        // A client may have left or accepted an offer since the last calendar refresh.
        waitlistCache.clear(salon);
        const request = waitlistCache.read(
          salon,
          () => api.waitlist(orgId, locationId, date, scope.current?.signal).then(checkedWaitlist),
          cacheKey,
          signal,
        );
        pending.current = request;
        const list = await request;
        if (signal.aborted) return;
        const next = date < todayIn(props.timeZone) ? [] : waitlistOfDay(list, date);
        setEntries(next);
        setReadFailure(null);
        const current = next.find((item) => item.id === entry.id);
        if (current && current.status !== 'offered') props.onBook(current);
        else setNotice('changed');
        return;
      }

      const outcome = await withNetworkTimeout(
        removeWaitingEntry(api, orgId, locationId, entry.id).then((result) => {
          // A removal can finish after leaving this day or after the local timeout.
          waitlistCache.clear(salon);
          return result;
        }),
        signal,
      );
      if (signal.aborted) return;
      // A refresh started before this removal may still contain the entry.
      pending.current = null;
      setRetrying(false);
      setEntries((list) => list?.filter((e) => e.id !== entry.id) ?? null);
      setConfirm(null);
      setNotice(outcome === 'removed' ? { removed: entry.name } : 'changed');
    } catch (cause) {
      if (!signal.aborted && !clearDeniedList(cause)) {
        setError({ id: entry.id, cause });
      }
    } finally {
      if (!signal.aborted) {
        submitting.current = false;
        if (action === 'book') {
          pending.current = null;
          setRetrying(false);
        }
        setBusy(null);
      }
    }
  }

  if (!entries && !readFailure) return props.renderSummary?.(null, null) ?? null;

  const details = (
    <View style={styles.wrap} accessibilityLabel={w.title}>
      <Text role="heading" aria-level={2} style={styles.section}>
        {entries ? `${w.title} (${entries.length})` : w.title}
      </Text>
      {readError ? (
        <>
          <Text role="status" accessibilityLiveRegion="polite" style={styles.readError}>
            {readError}
          </Text>
          <Button
            kind="secondary"
            label={t.day.refresh}
            a11yLabel={`${t.day.refresh}: ${w.title}`}
            busy={retrying}
            onPress={retryRead}
          />
        </>
      ) : null}
      {entries?.length ? <Text style={styles.muted}>{w.hint}</Text> : null}
      {info ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {entries?.map((e) => (
        <Card key={e.id}>
          <WaitlistDetails entry={e} timeZone={props.timeZone} w={w} held={t.clients.status.held} />
          {error?.id === e.id ? <ErrorText>{errorText(error.cause, t)}</ErrorText> : null}
          {confirm === e.id ? (
            <>
              <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
                {fill(w.removeAsk, { name: e.name })}
              </Text>
              <View style={styles.row}>
                <Button
                  label={w.removeYes}
                  busy={busy === e.id}
                  disabled={busy !== null}
                  onPress={() => actOnEntry(e, 'remove')}
                />
                <Button
                  kind="secondary"
                  label={w.removeNo}
                  disabled={busy !== null}
                  onPress={() => {
                    setConfirm(null);
                    setError(null);
                  }}
                />
              </View>
            </>
          ) : (
            <View style={styles.row}>
              <Button
                kind="secondary"
                label={w.book}
                busy={busy === e.id}
                disabled={busy !== null || e.status === 'offered'}
                a11yLabel={fill(w.bookFor, { name: e.name })}
                onPress={() => actOnEntry(e, 'book')}
              />
              <Button
                kind="link"
                label={w.remove}
                disabled={busy !== null}
                a11yLabel={`${w.remove}: ${e.name}`}
                onPress={() => {
                  setNotice(null);
                  setError(null);
                  setConfirm(e.id);
                }}
              />
            </View>
          )}
        </Card>
      ))}
    </View>
  );
  return props.renderSummary
    ? props.renderSummary(readFailure ? null : (entries?.length ?? null), details)
    : details;
}

const WaitlistDetails = memo(function WaitlistDetails({
  entry,
  timeZone,
  w,
  held,
}: {
  entry: WaitlistEntry;
  timeZone: string;
  w: Dictionary['waitlist'];
  held: string;
}) {
  return (
    <>
      <View
        accessible
        role="group"
        accessibilityLabel={
          entry.autoBook === true ? `${entry.name}, ${w.automaticBooking}` : entry.name
        }
        style={styles.row}
      >
        <Text aria-hidden style={styles.name}>
          {entry.name}
        </Text>
        {entry.autoBook === true ? (
          <Text aria-hidden style={styles.autoBadge}>
            {w.automaticBooking}
          </Text>
        ) : null}
      </View>
      <Text style={styles.muted}>
        {entry.serviceName} · {entry.staffName ?? w.anyStaff}
      </Text>
      {entry.phone || entry.email ? (
        <View style={styles.row}>
          {entry.phone ? (
            <Button
              kind="link"
              label={entry.phone}
              onPress={() => void Linking.openURL(`tel:${entry.phone}`)}
            />
          ) : null}
          {entry.email ? (
            <Button
              kind="link"
              label={entry.email}
              onPress={() => void Linking.openURL(`mailto:${entry.email}`)}
            />
          ) : null}
        </View>
      ) : null}
      <Text style={styles.small}>
        {entry.status === 'offered' ? `${held} · ` : ''}
        {waitlistStatus(entry, timeZone, w)}
      </Text>
    </>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 10, marginTop: 8 },
  section: { marginTop: 8, fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  autoBadge: {
    backgroundColor: colors.soft,
    color: colors.ink,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontWeight: '600',
  },
  muted: { color: colors.muted, fontSize: 15 },
  readError: { color: colors.danger, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  name: { maxWidth: '100%', flexShrink: 1, fontSize: 17, fontWeight: '600', color: colors.ink },
  info: { color: '#2e7d32', fontSize: 15 },
});
