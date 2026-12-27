import { memo, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  ApiError,
  type ClientApi,
  type ClientVoucher,
  type ClientVoucherAdded,
  type Locale,
} from '../api';
import { errorText } from '../errors';
import { FormFeedback } from '../FormFeedback';
import { formatPrice, LOCALE_TAGS } from '../format';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, FieldInput, Pressable } from '../ui';
import { voucherLookupCode, voucherStatus } from '../voucherCode';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { wrapText } from './profile/text';
import { useBatchedRows } from './useBatchedRows';
import { useLargeText } from './useLargeText';
import { WalletProgress } from './WalletProgress';
import { walletWords } from './walletWords';

/** "27.12.2027": a day in the salon's own time, whatever the phone's zone. */
function voucherDay(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** "Portfel" → "Bony" (owner 26.12.2026): what is left on the client's gift vouchers. */
export const VouchersView = memo(function VouchersView(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  items: ClientVoucher[];
  onAdded: (voucher: ClientVoucher) => void;
  onSessionEnded: () => void;
}) {
  const { t, locale, items } = props;
  const words = walletWords[locale];
  return (
    <View style={{ gap: 16 }}>
      {items.length === 0 ? (
        <View style={{ gap: 4, paddingVertical: 12 }}>
          <Text role="status" style={styles.empty}>
            {words.empty}
          </Text>
          <Text style={[styles.muted, { textAlign: 'center' }]}>{words.emptyHint}</Text>
        </View>
      ) : null}
      {items.map((voucher) => (
        <VoucherCard key={voucher.id} voucher={voucher} t={t} locale={locale} />
      ))}
      <AddVoucher {...props} />
    </View>
  );
});

const VoucherCard = memo(function VoucherCard({
  voucher,
  t,
  locale,
}: {
  voucher: ClientVoucher;
  t: Dictionary;
  locale: Locale;
}) {
  const large = useLargeText();
  const words = walletWords[locale];
  const active = voucher.status === 'active';
  const [showCode, setShowCode] = useState(false);
  const [showHistory, setShowHistory] = useState(active);
  const money = (amount: number) => formatPrice(amount, voucher.currency, locale);
  const end = voucher.code.slice(-4);
  const ink = active ? styles.onDark : styles.onLight;
  const quiet = active ? styles.quietOnDark : styles.muted;
  const left = money(voucher.balanceGrosze);
  const total = fill(t.voucherCheck.total, { amount: money(voucher.amountGrosze) });
  return (
    <View role="region" aria-label={`${voucher.salonName} · ${end}`} style={{ gap: 10 }}>
      <View style={[styles.card, active ? styles.active : styles.inactive]}>
        <View style={[styles.top, large && { flexDirection: 'column', alignItems: 'stretch' }]}>
          <Text role="heading" aria-level={2} style={[styles.salon, ink, !large && { flex: 1 }]}>
            {voucher.salonName}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showCode ? words.hideCode : fill(words.showCode, { end })}
            accessibilityState={{ expanded: showCode }}
            aria-expanded={showCode}
            onPress={() => setShowCode((open) => !open)}
            style={styles.codeButton}
          >
            <Text style={[styles.end, ink]}>{showCode ? '×' : `•••• ${end}`}</Text>
          </Pressable>
        </View>
        {showCode ? (
          <Text selectable style={[styles.code, ink]}>
            {voucher.code.replace(/(.{4})(?=.)/g, '$1 ')}
          </Text>
        ) : null}
        <Text style={quiet}>
          {active ? t.voucherCheck.remaining : voucherStatus(voucher.status, t)}
        </Text>
        <Text style={[styles.balance, ink]}>{left}</Text>
        <WalletProgress
          dark={active}
          value={voucher.balanceGrosze}
          total={voucher.amountGrosze}
          label={`${t.voucherCheck.remaining}: ${left} ${total}`}
        />
        <Text style={quiet}>
          {total} ·{' '}
          {voucher.validUntil
            ? fill(t.voucherCheck.validUntil, { date: voucherDay(voucher.validUntil, locale) })
            : t.voucherCheck.noEnd}
        </Text>
      </View>
      {active ? (
        <Text role="heading" aria-level={3} style={[styles.section, { marginTop: 6 }]}>
          {t.bonuses.history}
        </Text>
      ) : (
        <Button
          kind="link"
          label={showHistory ? t.bonuses.hideHistory : t.bonuses.showHistory}
          expanded={showHistory}
          onPress={() => setShowHistory((open) => !open)}
        />
      )}
      {showHistory ? (
        <Card>
          <View role="list" aria-label={t.bonuses.history}>
            <Uses voucher={voucher} locale={locale} />
          </View>
        </Card>
      ) : null}
    </View>
  );
});

function Uses({ voucher, locale }: { voucher: ClientVoucher; locale: Locale }) {
  const words = walletWords[locale];
  const rows = [
    ...voucher.uses.map((use) => ({
      id: use.id,
      date: use.date,
      name: use.serviceName ?? words.used,
      amount: `−${formatPrice(use.amountGrosze, voucher.currency, locale)}`,
    })),
    {
      id: 'bought',
      date: voucher.soldDate,
      name: words.bought,
      amount: formatPrice(voucher.amountGrosze, voucher.currency, locale),
    },
  ];
  return useBatchedRows(rows).map((row, i) => (
    <View key={row.id} role="listitem" style={[styles.row, i > 0 && styles.line]}>
      <Text style={styles.name}>
        {voucherDay(row.date, locale)} · {row.name}
      </Text>
      <Text style={styles.amount}>{row.amount}</Text>
    </View>
  ));
}

function AddVoucher({
  api,
  t,
  locale,
  onAdded,
  onSessionEnded,
}: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onAdded: (voucher: ClientVoucher) => void;
  onSessionEnded: () => void;
}) {
  const words = walletWords[locale];
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [salons, setSalons] = useState<ClientVoucherAdded['chooseSalon']>([]);
  const [refused, setRefused] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown; locationId?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const pending = useRef<symbol | null>(null);
  useEffect(
    () => () => {
      pending.current = null;
    },
    [],
  );

  function edit(value: string) {
    setCode(value);
    setSalons([]);
    setRefused(false);
    setFailure(null);
  }

  async function add(locationId?: string) {
    if (pending.current || !code.trim()) return;
    const lookup = voucherLookupCode(code);
    setFailure(null);
    setRefused(!lookup);
    if (!lookup) return;
    const request = Symbol();
    pending.current = request;
    setBusy(true);
    try {
      const { voucher, chooseSalon } = await withNetworkTimeout(api.addVoucher(lookup, locationId));
      if (request !== pending.current) return;
      if (voucher) {
        edit('');
        setOpen(false);
        setDone(true);
        onAdded(voucher);
      } else setSalons(chooseSalon);
    } catch (cause) {
      if (request !== pending.current) return;
      if (!api.signedIn) return onSessionEnded();
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 400)) {
        // The same words for an unknown code and for a voucher in another account.
        setSalons([]);
        setRefused(true);
      } else setFailure({ cause, locationId });
    } finally {
      if (request === pending.current) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <View style={{ gap: 12 }}>
      {done ? (
        <Text role="status" style={styles.done}>
          {words.added}
        </Text>
      ) : null}
      <Button
        kind="secondary"
        label={`${open ? '−' : '+'} ${words.add}`}
        a11yLabel={words.add}
        expanded={open}
        disabled={busy}
        onPress={() => {
          setDone(false);
          edit('');
          setOpen(!open);
        }}
      />
      {open ? (
        <View style={{ gap: 12 }}>
          <Text aria-hidden style={styles.label}>
            {t.voucherCheck.code}
          </Text>
          <FieldInput
            autoFocus
            accessibilityLabel={t.voucherCheck.code}
            placeholder="ABCD EFGH"
            placeholderTextColor={colors.muted}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!busy}
            value={code}
            onChangeText={edit}
            onSubmitEditing={() => void add()}
            error={refused ? words.notAdded : undefined}
            style={styles.input}
          />
          {failure ? (
            <FormFeedback
              failure={{
                message: errorText(failure.cause, t),
                retry: () => void add(failure.locationId),
              }}
              retryLabel={t.retry}
              busy={busy}
            />
          ) : null}
          {salons.length ? (
            <View role="group" aria-label={words.chooseSalon} style={{ gap: 8 }}>
              <Text role="status" style={styles.section}>
                {words.chooseSalon}
              </Text>
              {salons.map((salon) => (
                <Button
                  key={salon.locationId}
                  kind="secondary"
                  label={salon.name}
                  disabled={busy}
                  onPress={() => void add(salon.locationId)}
                />
              ))}
            </View>
          ) : (
            <Button
              label={words.submit}
              busy={busy}
              disabled={!code.trim()}
              onPress={() => void add()}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 18, borderRadius: 18, gap: 8 },
  active: { backgroundColor: colors.ink },
  inactive: { backgroundColor: colors.soft },
  onDark: { color: colors.card },
  onLight: { color: colors.ink },
  quietOnDark: { ...wrapText, color: colors.silverBorder, fontSize: 14, lineHeight: 20 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  salon: { ...wrapText, minWidth: 0, fontSize: 16, fontWeight: '600' },
  codeButton: { justifyContent: 'center', alignItems: 'flex-end' },
  end: { fontSize: 15, fontWeight: '600' },
  code: { ...wrapText, fontFamily: 'monospace', fontSize: 26, fontWeight: '700', letterSpacing: 1 },
  balance: { ...wrapText, fontSize: 34, fontWeight: '800', marginTop: -4 },
  section: { ...wrapText, fontSize: 17, fontWeight: '700', color: colors.ink },
  empty: { ...wrapText, color: colors.ink, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  muted: { ...wrapText, color: colors.muted, fontSize: 14, lineHeight: 20 },
  label: { ...wrapText, fontSize: 13, fontWeight: '700', color: colors.muted, marginBottom: -8 },
  done: { ...wrapText, color: colors.success, fontSize: 15, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
    paddingVertical: 8,
  },
  line: { borderTopWidth: 1, borderTopColor: colors.line },
  name: {
    ...wrapText,
    flexBasis: 150,
    flexGrow: 1,
    flexShrink: 1,
    fontSize: 15,
    color: colors.ink,
  },
  amount: {
    marginLeft: 'auto',
    maxWidth: '100%',
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: colors.card,
    color: colors.ink,
    fontSize: 17,
  },
});
