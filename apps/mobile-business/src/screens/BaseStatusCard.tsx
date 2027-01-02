import { useEffect, useId, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { ApiError, type BaseIntegration, type BaseSyncRun, type BusinessApi } from '../api';
import {
  baseCardState,
  baseErrorText,
  checkedBaseStatus,
  isSyncOverdue,
  lastSyncLine,
  runFailed,
  runResultText,
} from '../baseStatus';
import { inUsa } from '../american';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { readSalonCard } from './SetupCard';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

export const statusCache = new SalonReadCache<BaseIntegration>();

function failureText(cause: unknown, t: Dictionary) {
  return cause instanceof ApiError && cause.code?.startsWith('BASE_')
    ? baseErrorText(cause.code, t)
    : errorText(cause, t) || t.error.network;
}

export function baseConnectionLabel(
  status: Pick<BaseIntegration, 'importedProducts' | 'tokenHint'>,
  t: Dictionary,
) {
  const pattern = t.shop.base.connected;
  // All supported translations put the optional product count after the middle dot.
  return fill(status.importedProducts ? pattern : pattern.split(' · ')[0]!, {
    hint: status.tokenHint ?? '',
    n: String(status.importedProducts),
  });
}

export function BaseStatusCard(props: {
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  onSynced: () => void;
  selected: boolean;
  connectedLabel: string;
  onSelect: () => void;
  onReady: (ready: boolean) => void;
}) {
  const { api, t, salon, onSynced, onReady } = props;
  const s = t.shop.base;
  const [status, setStatus] = useState<BaseIntegration | null>(null);
  const summaryId = useId();
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState<BaseSyncRun | null>(null);
  const lifetime = useScreenLifetime(salon);
  const syncing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [syncFailure, setSyncFailure] = useState<{ cause: unknown } | null>(null);
  const error = syncFailure
    ? failureText(syncFailure.cause, t)
    : result?.errorCode
      ? baseErrorText(result.errorCode, t)
      : '';

  const [readFailure, setReadFailure] = useState<{ cause: unknown } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStatus(null);
    setReadFailure(null);
    readSalonCard(
      statusCache,
      salon,
      signal,
      () => api.baseStatus(salon.orgId, salon.locationId).then(checkedBaseStatus),
      salonSelectionKey(salon),
    ).then(
      (next) => {
        if (signal.aborted) return;
        // The owner connects or repairs Base in the cabinet, outside this app.
        if (baseCardState(next).kind !== 'on' || next.lastErrorCode || isSyncOverdue(next))
          statusCache.clear(salon);
        setStatus(next);
        onReady(baseCardState(next).kind === 'on');
      },
      (e: unknown) => {
        if (!signal.aborted) {
          setReadFailure({ cause: e });
          onReady(false);
        }
      },
    );
    return () => controller.abort();
  }, [api, salon, attempt, onReady]);

  const sync = async () => {
    if (syncing.current) return;
    const signal = lifetime.current!.signal;
    syncing.current = true;
    setBusy(true);
    setSyncFailure(null);
    setResult(null);
    try {
      const run = await withNetworkTimeout(api.syncBase(salon.orgId, salon.locationId), signal);
      statusCache.clear(salon);
      if (signal.aborted) return;
      // Neither finished nor explained: say so instead of showing nothing.
      if (!run || (!run.errorCode && runFailed(run)))
        throw new Error('Incomplete Base sync result');
      setResult(run);
      setAttempt((n) => n + 1);
      onSynced();
    } catch (e) {
      statusCache.clear(salon);
      if (!signal.aborted) setSyncFailure({ cause: e });
    } finally {
      syncing.current = false;
      if (!signal.aborted) setBusy(false);
    }
  };

  const title = (summary?: string) => (
    <Text
      style={styles.name}
      role="heading"
      aria-level={2}
      aria-describedby={summary ? summaryId : undefined}
      accessibilityLabel={Platform.OS !== 'web' && summary ? `${s.title}: ${summary}` : undefined}
    >
      {s.title}
    </Text>
  );
  const radio = (available: boolean) => (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={s.title}
      accessibilityState={{ checked: props.selected, disabled: !available }}
      aria-checked={props.selected}
      aria-disabled={!available}
      disabled={!available}
      onPress={props.onSelect}
      style={{ alignItems: 'flex-end', justifyContent: 'center' }}
    >
      <SourceMark checked={props.selected} />
    </Pressable>
  );
  // Base works with Polish marketplaces: a salon in the USA sees it only when it is connected.
  if (inUsa() && !readFailure && (!status || baseCardState(status).kind === 'off')) return null;
  if (!status) {
    return (
      <View style={{ gap: 4 }}>
        {title()}
        {readFailure ? (
          <>
            <ErrorText>{failureText(readFailure.cause, t)}</ErrorText>
            <Button
              kind="secondary"
              label={t.day.refresh}
              a11yLabel={`${t.day.refresh}: ${s.title}`}
              onPress={() => {
                setReadFailure(null);
                setAttempt((n) => n + 1);
              }}
            />
          </>
        ) : (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={`${s.title}: ${t.loading}`}
            style={styles.skeleton}
          />
        )}
      </View>
    );
  }
  const state = baseCardState(status);
  if (state.kind === 'off')
    return (
      <View accessible={false} role="group" accessibilityLabel={s.title}>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            {title(s.off)}
            <Text nativeID={summaryId} aria-hidden style={styles.small}>
              {s.off}
            </Text>
          </View>
          {radio(false)}
        </View>
      </View>
    );

  const connected = baseConnectionLabel(status, t);
  const lastSync = lastSyncLine(status, t);
  const reportedError = status.lastErrorCode && baseErrorText(status.lastErrorCode, t);
  const warning =
    state.kind === 'fix'
      ? state.reason === 'reconnect'
        ? s.reconnect
        : s.configure
      : status.lastErrorCode || isSyncOverdue(status)
        ? lastSync
        : '';
  return (
    <View role="group" accessibilityLabel={s.title} accessible={false}>
      <View style={{ gap: 4 }}>
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t.navigation.more}: ${s.title}`}
            accessibilityState={{ expanded, disabled: busy }}
            aria-expanded={expanded}
            style={{ flex: 1, justifyContent: 'center' }}
            disabled={busy}
            onPress={() => {
              if (state.kind === 'on' && !props.selected) props.onSelect();
              else setExpanded(!expanded);
            }}
          >
            {title(warning || connected)}
            <Text
              nativeID={warning ? summaryId : undefined}
              role={warning ? 'alert' : undefined}
              style={[styles.small, warning ? styles.warning : undefined]}
            >
              {warning || props.connectedLabel}
            </Text>
          </Pressable>
          {radio(state.kind === 'on')}
        </View>
        {/* Keep the detailed connection description available to the heading when collapsed. */}
        <Text
          nativeID={!warning ? summaryId : undefined}
          style={[styles.small, !expanded && { display: 'none' }]}
        >
          {connected}
        </Text>
        {expanded && (
          <>
            {!warning && <Text style={styles.small}>{lastSync}</Text>}
            {state.kind === 'on' && (
              <>
                <Text style={styles.small}>
                  {fill(s.every, { n: String(status.syncEveryMinutes) })}
                </Text>
                {result && !runFailed(result) ? (
                  <Text role="status" accessibilityLiveRegion="polite" style={styles.text}>
                    {runResultText(result, t)}
                  </Text>
                ) : null}
                {error && error !== reportedError ? <ErrorText>{error}</ErrorText> : null}
                <Button label={s.syncNow} busy={busy} onPress={sync} />
              </>
            )}
          </>
        )}
      </View>
    </View>
  );
}

export function SourceMark({ checked }: { checked: boolean }) {
  return (
    <View
      style={{
        width: 22,
        height: 22,
        borderRadius: 11,
        borderWidth: checked ? 7 : 2,
        borderColor: checked ? colors.accent : colors.line,
      }}
    />
  );
}

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  warning: { color: colors.danger },
  text: { fontSize: 15, color: colors.ink },
  small: { color: colors.muted, fontSize: 14 },
  skeleton: { height: 16, width: '75%', borderRadius: 4, backgroundColor: colors.soft },
}));
