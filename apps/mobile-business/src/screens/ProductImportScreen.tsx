import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { listGap } from '../listGap';
import { ApiError, type BusinessApi, type Locale } from '../api';
import { baseErrorText } from '../baseStatus';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { OfflineBanner } from '../OfflineBanner';
import {
  basePreview,
  importSelected,
  startProgress,
  type ImportProgress,
  type ImportRow,
  type ImportSummary,
  type Preview,
} from '../productImport';
import { BusinessNetworkContext, Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { BaseStatusCard, SourceMark, statusCache } from './BaseStatusCard';
import { useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { importWords, foundProducts } from './importWords';
import type { SalonChoice } from './SalonsScreen';
import { simpleShopWords } from './simpleShopWords';
import { shopPolicyWords } from './shopPolicyWords';
import { themedStyles } from '../theme';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

function validRow(row: ImportRow) {
  return (
    typeof row?.key === 'string' &&
    row.key.trim().length > 0 &&
    typeof row.name === 'string' &&
    (row.priceGrosze === null || Number.isSafeInteger(row.priceGrosze)) &&
    (row.stock === null || Number.isSafeInteger(row.stock))
  );
}

type Service = ReturnType<BusinessApi['productImport']>;
type Batch = Awaited<ReturnType<Service['fromFile'] | Service['fromBase']>>;
type SkipReason = Batch['skipped'][number]['reason'];
type Progress = ImportProgress & { skippedRows: Map<string, SkipReason> };

// importSelected aggregates reasons. Keep their row keys too, but only for complete batches.
function trackRows(service: Service, progress: Progress): Service {
  function record<T extends Batch>(result: T, keys: string[], signal: AbortSignal): T {
    const { created, updated, skipped } = result;
    if (
      signal.aborted ||
      !Number.isSafeInteger(created) ||
      created < 0 ||
      !Number.isSafeInteger(updated) ||
      updated < 0 ||
      !Array.isArray(skipped) ||
      created + updated + skipped.length !== keys.length
    )
      throw new Error('Invalid import counts');
    const pending = new Set(keys);
    const rows = new Map<string, SkipReason>();
    for (const item of skipped) {
      const key = 'key' in item ? item.key : item.externalId;
      if (
        !pending.delete(key) ||
        !Object.hasOwn(importWords.en, item.reason) ||
        !/^[A-Z_]+$/.test(item.reason)
      )
        throw new Error('Invalid skipped product');
      rows.set(key, item.reason);
    }
    for (const [key, reason] of rows) progress.skippedRows.set(key, reason);
    return result;
  }
  return {
    ...service,
    fromFile: async (id, items, signal) =>
      record(
        await service.fromFile(id, items, signal),
        items.map((item) => item.key),
        signal,
      ),
    fromBase: async (items, signal) =>
      record(
        await service.fromBase(items, signal),
        items.map((item) => item.externalId),
        signal,
      ),
  };
}

type Props = {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  /** The shop for clients does not work in the salon's country yet. */
  closed?: boolean;
  onClose: () => void;
  onSynced?: () => void;
};

export default function ProductImportScreen({
  api,
  salon,
  t,
  locale,
  closed,
  onClose,
  onSynced,
}: Props) {
  const w = importWords[locale];
  const shop = simpleShopWords[locale];
  const network = useContext(BusinessNetworkContext)!;
  const notice = useSyncExternalStore(network.subscribe, network.snapshot);
  const lifetime = useScreenLifetime(salon);
  const service = useMemo(() => api.productImport(salon.orgId, salon.locationId), [api, salon]);
  const [ready, setReady] = useState(false);
  const [source, setSource] = useState<'base' | 'file'>('base');
  const [attempt, retry] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [inSalonShop, showInSalon] = useState(true);
  const [online, showInMarket] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [selected, setSelected] = useState(() => new Set<string>());
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<
    (ImportSummary & { rows: { key: string; name: string; reason: SkipReason }[] }) | null
  >(null);
  const [unfinished, setUnfinished] = useState<Progress | null>(null);
  const picking = useRef(false);

  function show(next: Preview) {
    setUnfinished(null);
    setPreview(next);
    setSelected(new Set(next.products.map((p) => p.key)));
  }

  useEffect(() => {
    if (source !== 'base' || !ready || preview) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError('');
    setLoading(true);
    basePreview((page) => withNetworkTimeout(service.page(page, signal), signal)).then(
      (result) => {
        if (!signal.aborted) {
          setLoading(false);
          if (result.products.every(validRow)) show(result);
          else setError(t.error.generic);
        }
      },
      (cause) => {
        if (!signal.aborted) {
          setLoading(false);
          setError(importError(cause, t, locale));
        }
      },
    );
    return () => controller.abort();
  }, [service, source, ready, attempt, locale, t, preview]);

  async function pick() {
    if (picking.current) return;
    picking.current = true;
    const signal = lifetime.current!.signal;
    let readingFile = false;
    try {
      const picker = await import('expo-document-picker');
      const result = await picker.getDocumentAsync({
        type: ['text/csv', 'text/xml', 'application/xml', 'text/plain', 'application/vnd.ms-excel'],
        copyToCacheDirectory: true,
        base64: false,
      });
      if (signal.aborted || result.canceled) return;
      const asset = result.assets[0];
      if (!asset) return;
      readingFile = true;
      setSource('file');
      setError('');
      setPreview(null);
      setLoading(true);
      try {
        // The picker may omit the size. Avoid reading known oversized files into memory.
        if (asset.size !== undefined && asset.size > MAX_FILE_BYTES) {
          setError(w.large);
          return;
        }
        const file = asset.file ?? (await (await fetch(asset.uri)).blob());
        if (signal.aborted) return;
        if (!file.size) {
          setError(w.invalid);
          return;
        }
        if (file.size > MAX_FILE_BYTES) {
          setError(w.large);
          return;
        }
        const type = /\.xml$/i.test(asset.name) ? 'application/xml' : 'text/csv';
        const feed = await withNetworkTimeout(service.preview(file, type, signal), signal);
        if (signal.aborted) return;
        if (
          typeof feed?.feedId !== 'string' ||
          !feed.feedId.trim() ||
          !Number.isSafeInteger(feed.unreadable) ||
          feed.unreadable < 0 ||
          !Array.isArray(feed.products) ||
          !feed.products.length ||
          !feed.products.every(validRow) ||
          new Set(feed.products.map((row) => row.key)).size !== feed.products.length
        ) {
          setError(w.invalid);
          return;
        }
        show(feed);
      } finally {
        if (asset.file) URL.revokeObjectURL(asset.uri);
      }
    } catch (cause) {
      if (!signal.aborted) setError(importError(cause, t, locale));
    } finally {
      picking.current = false;
      if (readingFile && !signal.aborted) setLoading(false);
    }
  }

  async function submit() {
    if (!preview || !selected.size || busy) return;
    const signal = lifetime.current!.signal;
    Keyboard.dismiss();
    setBusy(true);
    setError('');
    const progress = unfinished ?? {
      ...startProgress(preview.unreadable),
      skippedRows: new Map<string, SkipReason>(),
    };
    try {
      const result = await importSelected(
        trackRows(service, progress),
        preview,
        selected,
        { inSalonShop, online },
        signal,
        progress,
      );
      if (!signal.aborted) {
        const rows = preview.products.flatMap(({ key, name }) => {
          const reason = progress.skippedRows.get(key);
          return reason ? [{ key, name, reason }] : [];
        });
        setSummary({ ...result, rows });
      }
    } catch (cause) {
      if (!signal.aborted) {
        if (progress.done.size) setUnfinished(progress);
        setError(importError(cause, t, locale));
      }
    } finally {
      // A previous batch may have succeeded even if the last response was lost.
      statusCache.clear(salon);
      if (!signal.aborted) {
        setBusy(false);
        onSynced?.();
      }
    }
  }

  function back() {
    if (busy) return;
    if (choosing && !summary) {
      setError('');
      setChoosing(false);
    } else onClose();
  }

  /** Products already sent went to the earlier choice: the next import sends all of them again. */
  const changed = (set: (value: boolean) => void) => (value: boolean) => {
    setUnfinished(null);
    set(value);
  };
  const enabled = source === 'base' && ready;
  return (
    <Modal onRequestClose={back}>
      <SafeAreaView style={styles.page}>
        <KeyboardAvoidingView
          style={styles.page}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <OfflineBanner t={t} notice={notice} />
          {!summary && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={back}
              style={styles.back}
            >
              <Text style={styles.name}>
                {choosing ? t.shop.back : '‹ ' + t.navigation.shopSettingsTab}
              </Text>
            </Pressable>
          )}
          {summary ? (
            <FlatList
              data={summary.rows}
              contentContainerStyle={{ padding: 16 }}
              ListHeaderComponentStyle={summary.rows.length ? gaps.header : undefined}
              ItemSeparatorComponent={gaps.row}
              ListHeaderComponent={
                <View style={{ gap: 12 }}>
                  <Heading>{w.result}</Heading>
                  <Card>
                    <Text style={styles.name}>
                      {w.loaded} · {summary.loaded}
                    </Text>
                    <Text style={styles.name}>
                      {w.skipped} · {summary.skipped}
                    </Text>
                    {[...summary.reasons].map(([reason, n]) => (
                      <Text style={styles.hint} key={reason}>
                        {w[reason]} · {n}
                      </Text>
                    ))}
                  </Card>
                </View>
              }
              renderItem={({ item }) => (
                <Text style={styles.hint}>
                  {item.name.trim() || item.key} · {w[item.reason]}
                </Text>
              )}
            />
          ) : choosing && preview ? (
            <ProductChoices
              rows={preview.products}
              locale={locale}
              t={t}
              currency={salon.currency}
              selected={selected}
              onChange={setSelected}
              disabled={busy}
            />
          ) : (
            <ScrollView contentContainerStyle={styles.content}>
              <Heading>{w.title}</Heading>
              <Text style={styles.name}>{w.from}</Text>
              <Card>
                <BaseStatusCard
                  api={api}
                  salon={salon}
                  t={t}
                  selected={enabled}
                  onReady={setReady}
                  connectedLabel={w.connected}
                  onSynced={() => onSynced?.()}
                  onSelect={() => {
                    if (picking.current || enabled) return;
                    setPreview(null);
                    setSource('base');
                    retry((n) => n + 1);
                  }}
                />
                <Pressable
                  accessibilityRole="radio"
                  aria-checked={source === 'file'}
                  accessibilityState={{ checked: source === 'file' }}
                  accessibilityLabel={w.file}
                  style={[styles.row, styles.line]}
                  onPress={pick}
                >
                  <View style={styles.grow}>
                    <Text style={styles.name}>{w.file}</Text>
                    <Text style={styles.hint}>{w.sites}</Text>
                  </View>
                  <SourceMark checked={source === 'file'} />
                </Pressable>
              </Card>
              {!!error && <ErrorText>{error}</ErrorText>}
              {enabled && !!error && (
                <Button kind="secondary" label={t.retry} onPress={() => retry((n) => n + 1)} />
              )}
              {closed ? (
                <Text style={styles.hint}>{t.salonCountry.shopClosed}</Text>
              ) : (
                <>
                  <Text style={styles.name}>{w.where}</Text>
                  <Card>
                    <Channel label={shop.salon} value={inSalonShop} change={changed(showInSalon)} />
                    <Channel
                      label={shop.market}
                      value={online}
                      change={changed(showInMarket)}
                      divider
                    />
                  </Card>
                </>
              )}
              {loading ? (
                <Text role="status" style={styles.hint}>
                  {t.loading}
                </Text>
              ) : (
                preview && (
                  <Text role="status" accessibilityLiveRegion="polite" style={styles.hint}>
                    {preview.products.length
                      ? foundProducts(locale, preview.products.length)
                      : t.salon.choiceNone}
                  </Text>
                )
              )}
            </ScrollView>
          )}
          <View style={styles.footer}>
            {choosing && !!error && <ErrorText>{error}</ErrorText>}
            {choosing && !summary && unfinished && (
              <Text role="status" accessibilityLiveRegion="polite" style={styles.name}>
                {w.loaded} · {unfinished.summary.loaded}
              </Text>
            )}
            {summary ? (
              <Button label={shopPolicyWords[locale].done} onPress={onClose} />
            ) : choosing ? (
              <Button
                label={unfinished ? t.retry : fill(w.submit, { n: String(selected.size) })}
                onPress={submit}
                busy={busy}
                disabled={!selected.size}
              />
            ) : (
              <Button
                label={w.next}
                disabled={loading || !preview?.products.length || (source === 'base' && !ready)}
                onPress={() => setChoosing(true)}
              />
            )}
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

function importError(cause: unknown, t: Dictionary, locale: Locale) {
  const code = cause instanceof ApiError ? cause.code : undefined;
  if (code?.startsWith('BASE_')) return baseErrorText(code, t);
  if (code === 'FEED_TOO_LARGE') return importWords[locale].large;
  if (code === 'FEED_EMPTY' || code === 'UNSUPPORTED_FEED') return importWords[locale].invalid;
  return errorText(cause, t) || t.offline.title;
}

function Channel({
  value,
  change,
  label,
  divider,
}: {
  value: boolean;
  change: (value: boolean) => void;
  label: string;
  divider?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      aria-checked={value}
      accessibilityLabel={label}
      onPress={() => change(!value)}
      style={[styles.row, divider && styles.line]}
    >
      <Text style={[styles.grow, styles.name]}>{label}</Text>
      <View
        style={{
          width: 46,
          height: 28,
          padding: 3,
          borderRadius: 14,
          backgroundColor: value ? colors.accent : colors.line,
          alignItems: value ? 'flex-end' : 'flex-start',
        }}
      >
        <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: colors.card }} />
      </View>
    </Pressable>
  );
}

function Check({ value }: { value: boolean | 'mixed' }) {
  return (
    <View aria-hidden style={[styles.box, value && styles.checked]}>
      <Text allowFontScaling={false} style={styles.tick}>
        {value === 'mixed' ? '−' : value ? '✓' : ''}
      </Text>
    </View>
  );
}

function ProductChoices({
  rows,
  selected,
  onChange,
  disabled,
  currency,
  t,
  locale,
}: {
  rows: ImportRow[];
  selected: Set<string>;
  onChange: (selected: Set<string>) => void;
  disabled: boolean;
  currency: string;
  t: Dictionary;
  locale: Locale;
}) {
  const w = importWords[locale];
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matches = useMemo(
    () => (query ? rows.filter((row) => row.name.toLowerCase().includes(query)) : rows),
    [rows, query],
  );
  const all = selected.size === rows.length;
  const checked = all || (selected.size ? 'mixed' : false);
  const count = fill(w.count, { n: String(selected.size), total: String(rows.length) });
  return (
    <FlatList
      data={matches}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
      ListHeaderComponent={
        <View style={{ gap: 10, paddingBottom: 4 }}>
          <Heading>{w.select}</Heading>
          <TextInput
            style={styles.search}
            value={search}
            accessibilityLabel={w.search}
            placeholder={w.search}
            placeholderTextColor={colors.placeholder}
            onChangeText={setSearch}
            editable={!disabled}
            returnKeyType="search"
          />
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={w.all}
            accessibilityValue={{ text: count }}
            accessibilityState={{ checked, disabled }}
            aria-checked={checked}
            disabled={disabled}
            onPress={() => onChange(new Set(all ? [] : rows.map((row) => row.key)))}
            style={[styles.row, { flexWrap: 'wrap' }]}
          >
            <Check value={checked} />
            <Text style={[styles.name, { flexGrow: 1, flexShrink: 1 }]}>{w.all}</Text>
            <Text accessibilityLiveRegion="polite" style={styles.hint}>
              {count}
            </Text>
          </Pressable>
        </View>
      }
      renderItem={({ item, index }) => {
        const active = selected.has(item.key);
        const price =
          item.priceGrosze == null ? '—' : formatPrice(item.priceGrosze, currency, locale);
        const priceAndStock =
          item.stock == null
            ? price
            : price + ' · ' + fill(t.shop.pieces, { n: String(item.stock) });
        const detail = item.nameReviewPending
          ? priceAndStock + ' · ' + w.nameReviewPending
          : priceAndStock;
        const name = item.name || item.key;
        return (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: active, disabled }}
            aria-checked={active}
            accessibilityLabel={name + ', ' + detail}
            disabled={disabled}
            onPress={() => {
              const next = new Set(selected);
              if (active) next.delete(item.key);
              else next.add(item.key);
              onChange(next);
            }}
            style={[
              styles.row,
              styles.product,
              index > 0 && styles.line,
              index === 0 && styles.first,
              index === matches.length - 1 && styles.last,
            ]}
          >
            <Check value={active} />
            <View aria-hidden style={[styles.thumbnail, !active && styles.dim]}>
              <View style={styles.placeholder} />
            </View>
            <View style={[styles.grow, !active && styles.dim]}>
              <Text style={styles.name}>{name}</Text>
              <Text style={styles.hint}>{detail}</Text>
            </View>
          </Pressable>
        );
      }}
    />
  );
}

const gaps = listGap(12);

const styles = themedStyles(() => ({
  page: { flex: 1, backgroundColor: colors.background },
  grow: { flex: 1, minWidth: 0 },
  back: { paddingHorizontal: 16, justifyContent: 'center', marginTop: 8 },
  content: { padding: 16, gap: 12 },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink },
  hint: { fontSize: 14, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 5 },
  line: { borderTopColor: colors.line, borderTopWidth: 1 },
  footer: {
    padding: 12,
    paddingHorizontal: 16,
    backgroundColor: colors.card,
    borderTopColor: colors.line,
    borderTopWidth: 1,
    gap: 6,
  },
  search: {
    backgroundColor: colors.card,
    color: colors.ink,
    fontSize: 16,
    padding: 12,
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
  },
  box: {
    width: 26,
    height: 26,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { backgroundColor: colors.accent, borderColor: colors.accent },
  tick: { color: colors.onAccent, fontSize: 16, fontWeight: '800' },
  product: {
    backgroundColor: colors.card,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderColor: colors.line,
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },
  first: { borderTopWidth: 1, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  last: { borderBottomWidth: 1, borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  thumbnail: {
    height: 40,
    width: 40,
    borderRadius: 12,
    backgroundColor: colors.soft,
    justifyContent: 'center',
    alignItems: 'center',
  },
  placeholder: {
    height: 8,
    width: 30,
    borderRadius: 2,
    backgroundColor: colors.muted,
    opacity: 0.4,
  },
  dim: { opacity: 0.45 },
}));
