import { useCallback, useEffect, useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { baseStockWords } from '../../../shared/baseStockWords';
import {
  ApiError,
  type BaseIntegration,
  type BaseStock,
  type BusinessApi,
  type Locale,
} from '../api';
import { agoText, baseCardState, checkedBaseStatus, lastSyncLine } from '../baseStatus';
import { shortDay, timeIn, todayIn } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { themedStyles } from '../theme';
import { withNetworkTimeout } from './HistoryScreen';
import { invalidateSaleStock } from './ProductSalesSection';
import type { SalonChoice } from './SalonsScreen';
import { ShopBack } from './ShopBack';
import { StockGroup, StockRow } from './StockParts';

type Difference = BaseStock['differences'][number];

/** N67 "Base": who counts the goods, what waits to be sent and which counts differ. */
export default function BaseScreen({
  api,
  salon,
  t,
  locale,
  timeZone = 'Europe/Warsaw',
  onClose,
  onSynced,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  timeZone?: string;
  onClose: () => void;
  onSynced?: () => void;
}) {
  const w = baseStockWords[locale];
  const s = t.shop.base;
  const [status, setStatus] = useState<BaseIntegration | null>(null);
  const [stock, setStock] = useState<BaseStock | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  /** Said where the action is: under "Kto liczy towar" or under the product. */
  const [error, setError] = useState<{ at: string; text: string } | null>(null);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    const controller = screenRead(() => retry((n) => n + 1));
    const { signal } = controller;
    setLoadError('');
    async function load() {
      const next = checkedBaseStatus(await api.baseStatus(salon.orgId, salon.locationId));
      const counts = next.connected ? await api.baseStock(salon.orgId, salon.locationId) : null;
      if (signal.aborted) return;
      setStatus(next);
      setStock(counts);
    }
    withNetworkTimeout(load(), signal).catch((cause) => {
      if (!signal.aborted) setLoadError(errorText(cause, t) || t.error.network);
    });
    return () => controller.abort();
  }, [api, salon.orgId, salon.locationId, t, attempt]);

  const act = useCallback(
    async (at: string, send: () => Promise<BaseStock>) => {
      setBusy(true);
      setError(null);
      try {
        setStock(await withNetworkTimeout(send()));
        setOpen(null);
        if (at !== 'master') {
          invalidateSaleStock(salon, false);
          onSynced?.();
        }
      } catch (cause) {
        const code = cause instanceof ApiError ? cause.code : undefined;
        const text =
          code === 'BASE_STOCK_DIFFERENCES'
            ? w.chooseFirst
            : code === 'STOCK_CHANGED'
              ? w.changed
              : errorText(cause, t) || t.error.network;
        setError({ at, text });
        // The other count may be the news: show the numbers as they are now.
        if (code === 'STOCK_CHANGED')
          await api.baseStock(salon.orgId, salon.locationId).then(setStock, () => undefined);
      } finally {
        setBusy(false);
      }
    },
    [api, salon, onSynced, t, w],
  );

  const when = (iso: string) => {
    const day = todayIn(timeZone, new Date(iso));
    return day === todayIn(timeZone)
      ? `${t.day.today.toLowerCase()} ${timeIn(iso, timeZone)}`
      : `${shortDay(iso, timeZone, locale)} ${timeIn(iso, timeZone)}`;
  };
  const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
  const state = status && baseCardState(status);
  const hidden = stock
    ? stock.waiting - stock.queue.filter((x) => x.status === 'waiting').length
    : 0;

  return (
    <Modal onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} testID="base-screen">
          <ShopBack
            label={'‹ ' + t.businessMenu.shopSettings}
            a11yLabel={t.shop.back}
            onPress={onClose}
          />
          <Heading>{s.title}</Heading>
          {loadError ? (
            <>
              <ErrorText>{loadError}</ErrorText>
              <Button label={t.retry} onPress={() => retry((n) => n + 1)} />
            </>
          ) : !status || !state ? (
            <Text role="status" style={styles.muted}>
              {t.loading}
            </Text>
          ) : state.kind === 'off' ? (
            <Card>
              <Text style={styles.muted}>{s.off}</Text>
            </Card>
          ) : (
            <Card>
              <View style={styles.top}>
                <Text style={styles.name}>{w.connected}</Text>
                <Text style={styles.muted}>{agoText(status.lastSyncAt, t)}</Text>
              </View>
              <Text style={styles.muted}>
                {fill(w.counts, {
                  n: String(status.importedProducts),
                  check: String(stock?.differences.length ?? 0),
                })}
              </Text>
              {state.kind === 'fix' ? (
                <ErrorText>{state.reason === 'reconnect' ? s.reconnect : s.configure}</ErrorText>
              ) : status.lastErrorCode ? (
                <ErrorText>{lastSyncLine(status, t)}</ErrorText>
              ) : null}
            </Card>
          )}
          {!loadError && stock ? (
            <>
              <Text role="heading" aria-level={2} style={styles.title}>
                {w.who}
              </Text>
              <View
                role="radiogroup"
                accessibilityLabel={w.who}
                style={styles.card}
                testID="base-master"
              >
                {(
                  [
                    ['base', s.title, w.baseHint],
                    ['vibni', 'VIBNI', w.vibniHint],
                  ] as const
                ).map(([master, name, hint], i) => {
                  const on = stock.master === master;
                  return (
                    <Pressable
                      key={master}
                      accessibilityRole="radio"
                      accessibilityLabel={name}
                      accessibilityHint={hint}
                      accessibilityState={{ checked: on, disabled: busy }}
                      aria-checked={on}
                      disabled={busy}
                      style={[styles.choice, i === 0 && styles.line]}
                      onPress={() => {
                        if (!on)
                          void act('master', () =>
                            api.baseStockMaster(salon.orgId, salon.locationId, master),
                          );
                      }}
                    >
                      <View style={{ flexShrink: 1, flexGrow: 1, minWidth: 0 }}>
                        <Text style={styles.name}>{name}</Text>
                        <Text style={styles.muted}>{hint}</Text>
                      </View>
                      <View aria-hidden style={[styles.box, on && styles.boxOn]}>
                        <Text style={{ color: colors.onAccent, fontWeight: '700' }}>
                          {on ? '✓' : ''}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              {error?.at === 'master' ? <ErrorText>{error.text}</ErrorText> : null}

              <StockGroup title={w.queue}>
                <View testID="base-queue">
                  {stock.queue.length ? null : (
                    <Text style={[styles.muted, { paddingVertical: 14 }]}>{w.nothing}</Text>
                  )}
                  {stock.queue.map((row, i) => (
                    <StockRow
                      key={row.id}
                      last={i === stock.queue.length - 1 && !hidden}
                      label={`${t.products.historyKinds[row.kind]} · ${row.name} ${signed(row.change)}`}
                      sub={[
                        when(row.at),
                        row.attempts > 0 &&
                          row.status === 'waiting' &&
                          fill(w.attempt, { n: String(row.attempts) }),
                        row.status === 'waiting' &&
                          row.baseBefore !== null &&
                          row.target !== null &&
                          fill(w.change, { from: String(row.baseBefore), to: String(row.target) }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      value={w[row.status]}
                    />
                  ))}
                  {hidden ? (
                    <Text style={[styles.muted, { paddingVertical: 12 }]}>
                      {fill(w.more, { n: String(hidden) })}
                    </Text>
                  ) : null}
                </View>
              </StockGroup>
              {stock.sending ? null : <Text style={styles.muted}>{w.off}</Text>}

              <StockGroup title={w.differ}>
                <View testID="base-differences">
                  {stock.differences.length ? null : (
                    <Text style={[styles.muted, { paddingVertical: 14 }]}>{w.agree}</Text>
                  )}
                  {stock.differences.map((row, i) => (
                    <DifferenceRow
                      key={row.productId}
                      row={row}
                      locale={locale}
                      last={i === stock.differences.length - 1}
                      open={open === row.productId}
                      busy={busy}
                      error={error?.at === row.productId ? error.text : ''}
                      onToggle={() => {
                        setError(null);
                        setOpen(open === row.productId ? null : row.productId);
                      }}
                      onChoose={(use) =>
                        void act(row.productId, () =>
                          api.resolveBaseStock(salon.orgId, salon.locationId, row.productId, {
                            use,
                            vibni: row.vibni,
                            base: row.base,
                          }),
                        )
                      }
                    />
                  ))}
                </View>
              </StockGroup>
              <Text style={styles.muted}>{w.silent}</Text>
            </>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function DifferenceRow({
  row,
  locale,
  last,
  open,
  busy,
  error,
  onToggle,
  onChoose,
}: {
  row: Difference;
  locale: Locale;
  last: boolean;
  open: boolean;
  busy: boolean;
  error: string;
  onToggle: () => void;
  onChoose: (use: 'base' | 'vibni') => void;
}) {
  const w = baseStockWords[locale];
  return (
    <View>
      <StockRow
        last={last || open}
        label={row.name}
        a11yLabel={`${w.choose} — ${row.name}`}
        sub={`VIBNI ${row.vibni} · Base ${row.base}`}
        value={w.choose}
        expanded={open}
        disabled={busy}
        onPress={onToggle}
      />
      {open ? (
        <View style={{ gap: 8, paddingBottom: 12 }}>
          <Button
            kind="secondary"
            busy={busy}
            label={fill(w.takeBase, { n: String(row.base) })}
            onPress={() => onChoose('base')}
          />
          <Button
            kind="secondary"
            busy={busy}
            label={fill(w.keepVibni, { n: String(row.vibni) })}
            onPress={() => onChoose('vibni')}
          />
          {error ? <ErrorText>{error}</ErrorText> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  top: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 10,
  },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  muted: { fontSize: 14, color: colors.muted, flexShrink: 1 },
  card: {
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  line: { borderBottomWidth: 1, borderColor: colors.line },
  choice: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  box: {
    width: 26,
    height: 26,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
}));
