import { OfflineError, onReadRetry } from '../network';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, FlatList, Platform, StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import { dayTitle } from '../day';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import {
  noticeKind,
  appendInboxPage,
  readInboxPage,
  type InboxPage,
  opensVisit,
  preserveReadReceipts,
  type Notice,
} from '../notifications';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { VisitScreen } from './VisitScreen';
import {
  LoadingSkeleton,
  SalonReadCache,
  useScreenLifetime,
  withNetworkTimeout,
} from './HistoryScreen';

type Load = 'initial' | 'refresh' | 'older';
type LoadError = { action: Load; cause: unknown };

let noticeCache = new SalonReadCache<InboxPage>();

/**
 * The bell: new online bookings, visits added, moved or cancelled — in this salon, newest first.
 * Opening one marks it read and shows the visit card. Never client contacts (the server leaves them out).
 */
export function NotificationsScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  canChange: boolean;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const n = t.notifications;
  const [inbox, setInbox] = useState(() => noticeCache.peek(salon));
  const shown = useRef(inbox);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [markErrors, setMarkErrors] = useState(new Map<string, unknown>());
  const [loading, setLoading] = useState<Load | null>(null);
  const [pendingReads, setPendingReads] = useState(0);
  const [markingAll, setMarkingAll] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const lifetime = useScreenLifetime(salon);
  const marking = useRef(new Set<string>());
  const reading = useRef<AbortSignal | null>(null);
  const publish = useCallback(
    (next: InboxPage) => {
      shown.current = next;
      noticeCache.set(salon, next);
      setInbox(next);
    },
    [salon],
  );

  const load = useCallback(
    async (action: Load) => {
      const signal = lifetime.current!.signal;
      if (reading.current === signal || marking.current.has('all')) return;
      const cached = noticeCache.peek(salon);
      const before = action === 'older' ? shown.current?.before : undefined;
      if (action === 'older' && !before) return;
      if (action === 'initial' && cached?.notices.length) return;
      onReadRetry(signal, () => void load(action === 'older' ? 'older' : 'refresh'));
      reading.current = signal;
      setLoadError(null);
      setLoading(action);
      try {
        if (action === 'initial' && cached) {
          const newest = await withNetworkTimeout(api.notifications(1, signal), signal);
          if (signal.aborted || newest[0]?.id === cached.newestId) return;
        }
        const fetchPage = () => readInboxPage(api, salon, before, signal);
        const page =
          action === 'initial' && !cached
            ? await noticeCache.read(salon, fetchPage, undefined, signal)
            : await withNetworkTimeout(fetchPage(), signal);
        if (signal.aborted) return;
        const current = shown.current;
        publish(
          before && current
            ? appendInboxPage(current, page)
            : { ...page, notices: preserveReadReceipts(page.notices, current?.notices ?? []) },
        );
      } catch (cause) {
        if (!signal.aborted) setLoadError({ action, cause });
      } finally {
        if (reading.current === signal) reading.current = null;
        if (!signal.aborted) setLoading(null);
      }
    },
    [api, salon, lifetime, publish],
  );

  useEffect(() => {
    void load('initial');
  }, [load]);

  useEffect(() => {
    if (openId) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, openId]);

  const markRead = useCallback(
    async (id?: string) => {
      const key = id ?? 'all';
      if (
        marking.current.has(key) ||
        marking.current.has('all') ||
        (!id && (reading.current || marking.current.size))
      )
        return;
      marking.current.add(key);
      if (!id) setMarkingAll(true);
      else setPendingReads((count) => count + 1);
      const signal = lifetime.current!.signal;
      try {
        await withNetworkTimeout(api.markNotificationsRead(id ? { ids: [id] } : { all: true }));
        // The all endpoint also marks notifications of the user's other salons.
        if (!id) noticeCache = new SalonReadCache<InboxPage>();
        if (signal.aborted) {
          noticeCache.clear(salon);
          return;
        }
        const current = shown.current;
        if (current) {
          const notices = current.notices.map((item) =>
            !item.read && (!id || item.id === id) ? { ...item, read: true } : item,
          );
          publish({ ...current, notices });
        }
        setMarkErrors((failed) => {
          if (!failed.size) return failed;
          if (!id) return new Map();
          const remaining = new Map(failed);
          remaining.delete(id);
          return remaining;
        });
      } catch (cause) {
        if (!signal.aborted) setMarkErrors((failed) => new Map(failed).set(key, cause));
      } finally {
        marking.current.delete(key);
        if (!signal.aborted) {
          if (!id) setMarkingAll(false);
          else setPendingReads((count) => count - 1);
        }
      }
    },
    [api, lifetime, salon, publish],
  );

  const opening = useRef(false);
  const open = useCallback(
    (notice: Notice) => {
      if (opening.current) return;
      if (!notice.read) void markRead(notice.id);
      if (opensVisit(notice)) {
        opening.current = true;
        setOpenId(notice.appointmentId);
      }
    },
    [markRead],
  );

  const { locale } = props;
  const renderItem = useCallback(
    ({ item }: { item: Notice }) => (
      <NoticeRow
        notice={item}
        t={t}
        locale={locale}
        open={open}
        error={!item.read && markErrors.has(item.id) ? errorText(markErrors.get(item.id), t) : null}
        retry={markRead}
        retryDisabled={markingAll}
      />
    ),
    [t, locale, open, markErrors, markRead, markingAll],
  );

  if (openId) {
    return (
      <VisitScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        id={openId}
        timeZone={props.timeZone}
        canChange={props.canChange}
        onBack={() => {
          opening.current = false;
          setOpenId(null);
        }}
        onChanged={() => undefined}
      />
    );
  }

  const list = inbox?.notices;
  const unread = list?.some((x) => !x.read) ?? false;
  return (
    <FlatList
      role="list"
      accessibilityLabel={n.title}
      data={list ?? []}
      renderItem={renderItem}
      contentContainerStyle={styles.screen}
      refreshing={loading === 'refresh'}
      onRefresh={() => void load('refresh')}
      ListHeaderComponent={
        <View style={styles.header}>
          <View style={styles.row}>
            <Button kind="link" label={n.back} onPress={onBack} />
          </View>
          <Heading>{n.title}</Heading>
          {unread ? (
            <View style={styles.row}>
              <Button
                kind="secondary"
                label={n.readAll}
                busy={markingAll}
                disabled={!!loading || pendingReads > 0}
                onPress={() => void markRead()}
              />
            </View>
          ) : null}
          {unread && markErrors.has('all') && (
            <>
              <ErrorText>{errorText(markErrors.get('all'), t)}</ErrorText>
              <Button
                kind="secondary"
                label={t.retry}
                disabled={!!loading || markingAll || pendingReads > 0}
                onPress={() => markRead()}
              />
            </>
          )}
          {loadError && loadError.action !== 'older' && (
            <ErrorText>{errorText(loadError.cause, t)}</ErrorText>
          )}
          {(loadError &&
            !(loadError.cause instanceof OfflineError) &&
            loadError.action !== 'older') ||
          (Platform.OS === 'web' && !!list?.length) ? (
            <Button
              kind="secondary"
              label={t.day.refresh}
              disabled={!!loading || markingAll}
              onPress={() => load('refresh')}
            />
          ) : null}
        </View>
      }
      ListEmptyComponent={
        !inbox || loading ? (
          loadError ? undefined : (
            <LoadingSkeleton label={t.loading} />
          )
        ) : !loadError && !inbox.before ? (
          <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
            {n.empty}
          </Text>
        ) : undefined
      }
      ListFooterComponent={
        inbox?.before ? (
          <View style={styles.header}>
            {loadError?.action === 'older' && (
              <ErrorText>{errorText(loadError.cause, t)}</ErrorText>
            )}
            <Button
              kind="secondary"
              label={t.history.more}
              busy={loading === 'older'}
              disabled={!!loading || markingAll}
              onPress={() => load('older')}
            />
          </View>
        ) : undefined
      }
    />
  );
}

const NoticeRow = memo(function NoticeRow({
  notice,
  t,
  locale,
  open,
  error,
  retry,
  retryDisabled,
}: {
  notice: Notice;
  t: Dictionary;
  locale: Locale;
  open: (notice: Notice) => void;
  error: string | null;
  retry: (id: string) => Promise<void>;
  retryDisabled: boolean;
}) {
  const n = t.notifications;
  const kind = n.kind[noticeKind(notice)];
  const source = notice.data.by === 'client' ? n.byClient : n.bySalon;
  const date = dayTitle(notice.data.date, locale);
  const detail = `${notice.data.customerName ?? t.day.walkIn} · ${notice.data.serviceName} · ${notice.data.staffName}`;
  const label = `${kind}, ${notice.data.time} ${detail}, ${date}, ${source}`;
  const content = (
    <View aria-hidden>
      <Card>
        <View style={styles.top}>
          <Text style={[styles.kind, notice.type === 'appointment.cancelled' && styles.bad]}>
            {notice.read ? '' : '● '}
            {kind}
          </Text>
          <Text style={styles.small}>{source}</Text>
        </View>
        <Text style={styles.value}>
          {date}, {notice.data.time}
        </Text>
        <Text style={styles.muted}>{detail}</Text>
      </Card>
    </View>
  );
  if (notice.read && !opensVisit(notice)) {
    return (
      <View accessible role="listitem" accessibilityLabel={label}>
        {content}
      </View>
    );
  }
  return (
    <View role="listitem">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={Platform.OS === 'web' && !notice.read ? `${n.unread}: ${label}` : label}
        accessibilityValue={Platform.OS !== 'web' && !notice.read ? { text: n.unread } : undefined}
        onPress={() => open(notice)}
        style={({ pressed }) => pressed && { opacity: 0.7 }}
      >
        {content}
      </Pressable>
      {error !== null && (
        <>
          <ErrorText>{error}</ErrorText>
          <Button
            kind="secondary"
            label={t.retry}
            a11yLabel={`${t.retry}: ${label}`}
            disabled={retryDisabled}
            onPress={() => retry(notice.id)}
          />
        </>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  header: { gap: 12 },
  screen: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  top: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  kind: { fontSize: 15, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  bad: { color: colors.danger },
  value: { fontSize: 17, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  small: { flexShrink: 1, color: colors.muted, fontSize: 13 },
});
