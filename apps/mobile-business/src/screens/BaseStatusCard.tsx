import { useEffect, useId, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { ApiError, type BaseIntegration, type BaseSyncRun, type BusinessApi } from '../api';
import {
  baseCardState,
  baseErrorText,
  checkedBaseStatus,
  isSyncOverdue,
  lastSyncLine,
  runResultText,
} from '../baseStatus';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText } from '../ui';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { readSalonCard } from './SetupCard';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';

const statusCache = new SalonReadCache<BaseIntegration>();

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
}) {
  const { api, t, salon, onSynced } = props;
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
      },
      (e: unknown) => {
        if (!signal.aborted) setReadFailure({ cause: e });
      },
    );
    return () => controller.abort();
  }, [api, salon, attempt]);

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
  if (!status) {
    return (
      <Card>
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
      </Card>
    );
  }
  const state = baseCardState(status);
  if (state.kind === 'off')
    return (
      <View accessible={false} role="group" accessibilityLabel={s.title}>
        <Card>
          {title(s.off)}
          <Text nativeID={summaryId} aria-hidden style={styles.small}>
            {s.off}
          </Text>
        </Card>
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
      <Card>
        {title(warning || connected)}
        <Text
          nativeID={summaryId}
          aria-hidden={!warning}
          role={warning ? 'alert' : undefined}
          style={[styles.text, warning ? styles.warning : undefined]}
        >
          {warning || connected}
        </Text>
        <Button
          kind="secondary"
          label={`${t.navigation.more} ${expanded ? '▴' : '▸'}`}
          a11yLabel={`${t.navigation.more}: ${s.title}`}
          expanded={expanded}
          disabled={busy}
          onPress={() => setExpanded(!expanded)}
        />
        {expanded && (
          <>
            <Text style={styles.small}>{warning ? connected : lastSync}</Text>
            {state.kind === 'on' && (
              <>
                <Text style={styles.small}>
                  {fill(s.every, { n: String(status.syncEveryMinutes) })}
                </Text>
                {result && !result.errorCode ? (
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
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  warning: { color: colors.danger },
  text: { fontSize: 15, color: colors.ink },
  small: { color: colors.muted, fontSize: 14 },
  skeleton: { height: 16, width: '75%', borderRadius: 4, backgroundColor: colors.soft },
});
