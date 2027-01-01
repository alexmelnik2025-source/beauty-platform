import { OfflineError, onReadRetry, readTimeout } from '../network';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, StyleSheet, Text, View } from 'react-native';
import { ApiError, type AuditLog, type BusinessApi, type Locale, type Location } from '../api';
import { isScheduleDate } from '../day';
import { errorText } from '../errors';
import {
  appendPage,
  historyFormatters,
  historyLine,
  historyTitle,
  type HistoryEntry,
} from '../history';
import type { Dictionary } from '../i18n';
import { Button, colors, ErrorText, Heading } from '../ui';
import type { SalonChoice } from './SalonsScreen';

// A stalled connection must release the screen and let the user retry. Late responses
// settle only the original promise and never update the UI or its cache.
export async function withNetworkTimeout<T>(request: Promise<T>, signal?: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        if (signal) {
          onAbort = () => reject(new Error('Screen closed'));
          if (signal.aborted) return onAbort();
          signal.addEventListener('abort', onAbort);
        }
        timer = setTimeout(() => reject(readTimeout(signal)), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

interface CacheEntry<T> {
  key: string;
  expires: number;
  result: Promise<T>;
  value?: T;
  pendingSignal?: AbortSignal;
}

// App creates fresh SalonChoice objects on sign-in, even for the same location.
// A weak key therefore keeps short-lived reads inside the selected account.
export class SalonReadCache<T> {
  private entries = new WeakMap<SalonChoice, CacheEntry<T>>();

  peek(salon: SalonChoice, key = ''): T | undefined {
    const entry = this.entries.get(salon);
    return entry && entry.key === key && entry.expires > Date.now() ? entry.value : undefined;
  }

  read(
    salon: SalonChoice,
    fetchValue: () => Promise<T>,
    key = '',
    signal?: AbortSignal,
  ): Promise<T> {
    const current = this.entries.get(salon);
    if (
      current &&
      current.key === key &&
      !current.pendingSignal?.aborted &&
      current.expires > Date.now()
    )
      return current.result;
    const result = fetchValue();
    const entry: CacheEntry<T> = {
      key,
      expires: Infinity,
      result: signal ? withNetworkTimeout(result, signal) : result,
      pendingSignal: signal,
    };
    this.entries.set(salon, entry);
    entry.result.then(
      (value) => {
        entry.value = value;
        entry.pendingSignal = undefined;
        entry.expires = Date.now() + 60_000;
      },
      () => {
        if (this.entries.get(salon) === entry) this.clear(salon);
      },
    );
    return entry.result;
  }

  set(salon: SalonChoice, value: T, key = '') {
    this.entries.set(salon, {
      key,
      expires: Date.now() + 60_000,
      result: Promise.resolve(value),
      value,
    });
  }

  clear(salon: SalonChoice) {
    this.entries.delete(salon);
  }
}

/** The salon as its settings screens read it. Clear it after every write: the version has changed. */
export const locationCache = new SalonReadCache<Location>();

// Capture the signal before awaiting: a later mount or filter gets a different lifetime.
export function useScreenLifetime(salon: SalonChoice, key = '') {
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [salon, key]);
  return lifetime;
}

export function LoadingSkeleton({ label }: { label: string }) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      style={styles.skeleton}
    >
      <View style={styles.skeletonLine} />
      <View style={[styles.skeletonLine, { width: '60%' }]} />
    </View>
  );
}

// Validate before deduplication and caching so a failed read can retry the same cursor.
function checkedPage(page: AuditLog): AuditLog {
  if (
    !Array.isArray(page?.items) ||
    (page.next != null && (typeof page.next !== 'string' || !page.next.trim()))
  )
    throw new ApiError(200, 'Invalid audit log page');
  for (const entry of page.items) {
    if (
      typeof entry?.id !== 'string' ||
      !entry.id.trim() ||
      typeof entry.action !== 'string' ||
      !entry.action.trim() ||
      (entry.entityName != null && typeof entry.entityName !== 'string') ||
      (entry.actor != null && (typeof entry.actor.name !== 'string' || !entry.actor.name.trim())) ||
      typeof entry.at !== 'string' ||
      !isScheduleDate(entry.at.slice(0, 10)) ||
      !Number.isFinite(Date.parse(entry.at)) ||
      (entry.date != null && (typeof entry.date !== 'string' || !isScheduleDate(entry.date)))
    )
      throw new ApiError(200, 'Invalid audit log entry');
  }
  return page;
}

const historyCache = new SalonReadCache<AuditLog>();
const HistoryRow = memo(function HistoryRow({
  entry,
  t,
  locale,
  timeZone,
  formatters,
}: {
  entry: HistoryEntry;
  t: Dictionary;
  locale: Locale;
  timeZone: string;
  formatters: ReturnType<typeof historyFormatters>;
}) {
  const title = Object.prototype.hasOwnProperty.call(t.history.actions, entry.action)
    ? historyTitle(entry, t)
    : entry.entityName
      ? `${t.history.otherChange}: ${entry.entityName}`
      : t.history.otherChange;
  const detail = historyLine(entry, t, locale, timeZone, formatters);
  return (
    <View accessible role="listitem" accessibilityLabel={`${title}. ${detail}`} style={styles.row}>
      <Text aria-hidden style={styles.title}>
        {title}
      </Text>
      <Text aria-hidden style={styles.muted}>
        {detail}
      </Text>
    </View>
  );
});

/**
 * Task 150: "Dziennik zmian" — the owner sees on the phone who changed services, the team,
 * schedules, rights, clients, loyalty and settings, and when. Newest first, 50 at a time.
 */
export function HistoryScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const h = t.history;

  const [page, setPage] = useState<AuditLog | null>(() => historyCache.peek(salon) ?? null);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const lifetime = useScreenLifetime(salon);

  const load = useCallback(
    async (previous?: AuditLog) => {
      const signal = lifetime.current!.signal;
      if (pending.current || signal.aborted) return;
      const cached = !previous && historyCache.peek(salon);
      if (cached) {
        setPage(cached);
        return;
      }
      onReadRetry(signal, () => void load(previous));
      pending.current = true;
      setBusy(true);
      setFailure(null);
      try {
        let result: AuditLog;
        if (previous?.next) {
          const older = checkedPage(
            await withNetworkTimeout(
              api.auditLog(salon.orgId, previous.next, undefined, signal),
              signal,
            ),
          );
          if (signal.aborted) return;
          result = {
            ...older,
            next: older.next === previous.next ? null : older.next,
            items: appendPage(previous.items, older.items),
          };
          historyCache.set(salon, result);
        } else {
          result = await historyCache.read(
            salon,
            async () => {
              const first = checkedPage(
                await api.auditLog(salon.orgId, undefined, undefined, signal),
              );
              return { ...first, items: appendPage([], first.items) };
            },
            undefined,
            signal,
          );
        }
        if (!signal.aborted) setPage(result);
      } catch (e) {
        if (!signal.aborted) setFailure(e);
      } finally {
        if (!signal.aborted) {
          pending.current = false;
          setBusy(false);
        }
      }
    },
    [api, salon, lifetime],
  );

  useEffect(() => {
    pending.current = false;
    void load();
  }, [load]);

  const { locale, timeZone } = props;
  const formatters = useMemo(() => historyFormatters(locale, timeZone), [locale, timeZone]);
  const renderItem = useCallback(
    ({ item }: { item: HistoryEntry }) => (
      <HistoryRow entry={item} t={t} locale={locale} timeZone={timeZone} formatters={formatters} />
    ),
    [t, locale, timeZone, formatters],
  );

  // Android's back button closes the screen instead of the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const retry =
    failure && !(failure instanceof OfflineError) ? (
      <>
        <ErrorText>{errorText(failure, t)}</ErrorText>
        <Button kind="secondary" label={t.retry} onPress={() => void load(page ?? undefined)} />
      </>
    ) : null;

  return (
    <FlatList
      role="list"
      accessibilityLabel={h.title}
      contentContainerStyle={styles.screen}
      data={page?.items ?? []}
      renderItem={renderItem}
      ListHeaderComponent={
        <HistoryHeader
          t={t}
          onBack={onBack}
          hasItems={!!page?.items.length}
          retry={!page && retry}
        />
      }
      ListEmptyComponent={
        page ? (
          <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
            {h.empty}
          </Text>
        ) : !failure ? (
          <LoadingSkeleton label={t.loading} />
        ) : undefined
      }
      ListFooterComponent={
        page && retry ? (
          retry
        ) : busy && page ? (
          <LoadingSkeleton label={t.loading} />
        ) : page?.next && !failure ? (
          <Button kind="secondary" label={h.more} onPress={() => void load(page)} />
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  skeleton: { backgroundColor: colors.card, borderRadius: 12, padding: 16, gap: 12 },
  skeletonLine: { backgroundColor: colors.soft, height: 14, borderRadius: 4 },
  screen: { padding: 20 },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  header: { gap: 12, marginBottom: 12 },
  row: {
    backgroundColor: colors.card,
    padding: 12,
    gap: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  title: { fontSize: 16, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
});

const HistoryHeader = memo(function HistoryHeader({
  t,
  onBack,
  hasItems,
  retry,
}: {
  t: Dictionary;
  onBack: () => void;
  hasItems: boolean;
  retry: React.ReactNode;
}) {
  const [showHint, setShowHint] = useState(false);
  const h = t.history;
  return (
    <View style={styles.header}>
      <View style={styles.actions}>
        <Button kind="link" label={h.back} onPress={onBack} />
        {hasItems ? (
          <Button
            kind="link"
            label="ⓘ"
            a11yLabel={`${t.navigation.more}: ${h.title}`}
            expanded={showHint}
            onPress={() => setShowHint((open) => !open)}
          />
        ) : null}
      </View>
      <Heading>{h.title}</Heading>
      {showHint ? <Text style={styles.muted}>{h.hint}</Text> : null}
      {retry}
    </View>
  );
});
