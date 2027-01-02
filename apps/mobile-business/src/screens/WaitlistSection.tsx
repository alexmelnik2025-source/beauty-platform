import { usPhone } from '../phone';
import { clockText } from '../american';
import { screenRead } from '../network';
import { type ReactNode, memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type SalonWaitlist } from '../api';
import { todayIn } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { waitlistWords } from '../waitlistWords';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import {
  canBookEntry,
  removeWaitingEntry,
  displayedEntry,
  waitlistOfDay,
  waitlistEntryStatus,
  type WaitlistEntry,
} from '../waitlist';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
import { themedStyles } from '../theme';

const waitlistCache = new SalonReadCache<SalonWaitlist>();

function validTimestamp(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function checkedWaitlist(list: SalonWaitlist, date: string) {
  if (!Array.isArray(list?.items)) throw new ApiError(200, 'Missing waitlist entries');
  // Reject before caching so a retry can fetch a usable list for this day.
  for (const entry of list.items) {
    if (!entry) throw new ApiError(200, 'Missing waitlist entry');
    if (entry.date !== date) continue;
    if (typeof entry.id !== 'string' || !entry.id.trim())
      throw new ApiError(200, 'Missing waitlist entry id');
    if (
      typeof entry.name !== 'string' ||
      !entry.name.trim() ||
      typeof entry.serviceName !== 'string' ||
      !entry.serviceName.trim() ||
      (entry.staffName != null && typeof entry.staffName !== 'string') ||
      (entry.phone != null && typeof entry.phone !== 'string') ||
      (entry.email != null && typeof entry.email !== 'string')
    )
      throw new ApiError(200, 'Invalid waitlist details');
    if (
      (canBookEntry(entry) && !validTimestamp(entry.createdAt)) ||
      (entry.status === 'notified' && entry.notifiedAt && !validTimestamp(entry.notifiedAt)) ||
      (entry.status === 'offered' &&
        entry.offerTime &&
        entry.offerExpiresAt &&
        !validTimestamp(entry.offerExpiresAt))
    )
      throw new ApiError(200, 'Invalid waitlist timestamp');
  }
  return list;
}

// removeWaitingEntry treats both a 404 and an accepted offer as "gone".
// Keep the distinction here because booked clients still belong on the salon list.
async function removeEntry(api: BusinessApi, salon: SalonChoice, id: string) {
  let booked = false;
  const outcome = await removeWaitingEntry(
    {
      async removeFromWaitlist(...args) {
        const result = await api.removeFromWaitlist(...args);
        booked =
          result !== null &&
          typeof result === 'object' &&
          'status' in result &&
          result.status === 'booked';
        return result;
      },
    },
    salon.orgId,
    salon.locationId,
    id,
  );
  return booked ? 'booked' : outcome;
}

export interface DayWaitlistProps {
  renderSummary?: (count: number | null, details: ReactNode) => ReactNode;
  standalone?: boolean;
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
 * Task 94: "Lista oczekujących" from the day tile or salon menu — clients who want a time on this
 * (full) day, with their contacts, for owners and managers (the server checks it too).
 * The booking action opens the new-visit form filled in for the client; "Usuń z listy" removes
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
  const countId = useId();
  const words = waitlistWords(t);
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
        () =>
          api
            .waitlist(orgId, locationId, date, scope.current?.signal)
            .then((list) => checkedWaitlist(list, date)),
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
        const next = waitlistOfDay(list, date).map((entry) => displayedEntry(api, entry));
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
          () =>
            api
              .waitlist(orgId, locationId, date, scope.current?.signal)
              .then((list) => checkedWaitlist(list, date)),
          cacheKey,
          signal,
        );
        pending.current = request;
        const list = await request;
        if (signal.aborted) return;
        const next =
          date < todayIn(props.timeZone)
            ? []
            : waitlistOfDay(list, date).map((item) => displayedEntry(api, item));
        setEntries(next);
        setReadFailure(null);
        const current = next.find((item) => item.id === entry.id);
        if (current && canBookEntry(current)) {
          if (typeof current.serviceId !== 'string' || !current.serviceId.trim())
            throw new ApiError(200, 'Missing waitlist service id');
          props.onBook(current);
        } else setNotice('changed');
        return;
      }

      const outcome = await withNetworkTimeout(
        removeEntry(api, salon, entry.id).then((result) => {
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
      setEntries((list) => {
        if (!list) return null;
        if (outcome === 'booked')
          return list.map((e) => (e.id === entry.id ? { ...e, status: 'booked' } : e));
        return list.filter((e) => e.id !== entry.id);
      });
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

  if (!props.standalone && !entries && !readFailure)
    return (
      props.renderSummary?.(null, <Text style={{ color: colors.text }}>{t.loading}</Text>) ?? null
    );
  const emptyPage = props.standalone && entries?.length === 0;

  const details = (
    <View style={styles.wrap} accessibilityLabel={w.title}>
      {props.standalone && !emptyPage && <Heading>{w.title}</Heading>}
      {(entries || !props.standalone) && (
        <Text
          role="heading"
          aria-level={2}
          accessibilityLabel={emptyPage ? w.title : undefined}
          aria-describedby={emptyPage ? countId : undefined}
          style={styles.section}
        >
          {w.title}
          {entries && <Text nativeID={countId}>{` (${entries.length})`}</Text>}
        </Text>
      )}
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
          <WaitlistDetails
            entry={e}
            timeZone={props.timeZone}
            w={w}
            words={words}
            held={t.clients.status.held}
          />
          {error?.id === e.id ? (
            <ErrorText>{errorText(error.cause, t) || t.error.network}</ErrorText>
          ) : null}
          {e.status === 'booked' ? null : confirm === e.id ? (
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
                label={props.renderSummary ? t.day.book : w.book}
                busy={busy === e.id}
                disabled={busy !== null || !canBookEntry(e)}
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
  words,
  held,
}: {
  entry: WaitlistEntry;
  timeZone: string;
  w: Dictionary['waitlist'];
  words: ReturnType<typeof waitlistWords>;
  held: string;
}) {
  return (
    <>
      <Text style={styles.name}>{entry.name}</Text>
      <Text style={styles.muted}>
        {entry.serviceName} · {entry.staffName ?? w.anyStaff}
      </Text>
      <WaitlistContacts phone={entry.phone} email={entry.email} w={w} />
      <Text style={styles.small}>
        {entry.windowFrom && entry.windowTo
          ? clockText(`${entry.windowFrom}–${entry.windowTo}`)
          : words.allDay}
      </Text>
      <Text style={styles.small}>{waitlistEntryStatus(entry, timeZone, w, words, held)}</Text>
    </>
  );
});

export function WaitlistContacts({
  phone,
  email,
  w,
}: {
  phone: string | null;
  email: string | null;
  w: Dictionary['waitlist'];
}) {
  const [failed, setFailed] = useState(false);
  if (!phone && !email) return null;

  async function open(url: string) {
    setFailed(false);
    try {
      await Linking.openURL(url);
    } catch {
      setFailed(true);
    }
  }

  return (
    <>
      <View style={styles.row}>
        {phone ? (
          <Button kind="link" label={usPhone(phone)} onPress={() => open(`tel:${phone}`)} />
        ) : null}
        {email ? (
          <Button kind="link" label={email} onPress={() => open(`mailto:${email}`)} />
        ) : null}
      </View>
      {failed ? <ErrorText>{w.contactError}</ErrorText> : null}
    </>
  );
}

const styles = themedStyles(() => ({
  wrap: { minWidth: 0, maxWidth: '100%', gap: 10, marginTop: 8 },
  section: { marginTop: 8, fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  row: { maxWidth: '100%', flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  muted: { color: colors.muted, fontSize: 15 },
  readError: { color: colors.danger, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  name: { maxWidth: '100%', fontSize: 17, fontWeight: '600', color: colors.ink },
  info: { color: colors.success, fontSize: 15 },
}));
