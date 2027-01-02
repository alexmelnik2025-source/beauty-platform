import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState, ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  type ClientApi,
  type ClientVoucher,
  type ClientVoucherOrder,
  type Locale,
} from '../../api';
import { errorText } from '../../errors';
import { formatPrice } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { Button, colors, ErrorText, Heading } from '../../ui';
import { voucherDay } from '../../voucherBuy';
import { compactVoucherCode } from '../../voucherCode';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { wrapText } from '../profile/text';
import { waysToPay, buyWords } from './buyWords';
import { GiftCard, voucherExpiry, WaitingCard } from './GiftCard';
import { ShareVoucher } from './ShareVoucher';
import { themedStyles } from '../../theme';

/** How often the phone at the till asks whether the salon took the money. */
const ASK_EVERY_MS = 5_000;

function hasId(id: unknown) {
  return typeof id === 'string' && id.trim() !== '';
}

function canShowVoucher(voucher: ClientVoucher, order: ClientVoucherOrder) {
  const { code, gift, salonName, amountGrosze, currency } = voucher;
  return (
    hasId(voucher.id) &&
    typeof voucher.canGive === 'boolean' &&
    (voucher.validUntil === null || voucherExpiry(voucher.validUntil) !== null) &&
    typeof code === 'string' &&
    compactVoucherCode(code) !== null &&
    typeof salonName === 'string' &&
    salonName.trim() !== '' &&
    amountGrosze === order.amountGrosze &&
    currency === order.currency &&
    (gift == null ||
      (typeof gift.to === 'string' &&
        (gift.from == null || typeof gift.from === 'string') &&
        (gift.message == null || typeof gift.message === 'string')))
  );
}

/** "Waiting for payment": the number to say at the till; after the payment, the voucher itself. */
export function VoucherOrderScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  order: ClientVoucherOrder;
  onBack: () => void;
  onSessionEnded: () => void;
}) {
  const { api, t, locale, order, onBack } = props;
  const words = buyWords[locale];
  const [voucher, setVoucher] = useState<ClientVoucher | null>(null);
  const [gone, setGone] = useState(false);
  const [asking, setAsking] = useState(false);
  const cancelling = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const ended = useEffectEvent(props.onSessionEnded);

  const refresh = useCallback(async () => {
    try {
      const list = await withNetworkTimeout(api.vouchers());
      if (!live.current || !Array.isArray(list?.items)) return;
      const paid = list.items.find((item) => item?.orderId === order.id);
      if (paid) {
        if (canShowVoucher(paid, order)) setVoucher(paid);
        return;
      }
      // Only a complete wallet can confirm that the order has disappeared.
      if (
        Array.isArray(list.orders) &&
        list.items.every((item) => item?.orderId === null || hasId(item?.orderId)) &&
        list.orders.every((waiting) => hasId(waiting?.id) && waiting.id !== order.id)
      ) {
        setGone(true);
      }
    } catch {
      // The next try, in a few seconds, may work. The number on the screen stays right.
      if (live.current && !api.signedIn) ended();
    }
  }, [api, order]);

  useEffect(() => {
    if (voucher || gone) return;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const next = () => {
      timer = setTimeout(() => {
        void (AppState.currentState === 'background' ? Promise.resolve() : refresh()).then(() => {
          if (active) next();
        });
      }, ASK_EVERY_MS);
    };
    next();
    const back = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      active = false;
      clearTimeout(timer);
      back.remove();
    };
  }, [voucher, gone, refresh]);

  async function cancel() {
    if (cancelling.current) return;
    cancelling.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const result = await withNetworkTimeout(api.cancelVoucherOrder(order.id));
      if (
        result?.id !== order.id ||
        (result.status !== 'cancelled' && result.status !== 'expired')
      ) {
        throw new ApiError(502, 'Unconfirmed voucher order cancellation');
      }
      if (live.current) onBack();
    } catch (cause) {
      if (!live.current) return;
      if (!api.signedIn) return props.onSessionEnded();
      if (cause instanceof ApiError && cause.code === 'VOUCHER_ORDER_PAID') await refresh();
      else setFailure(cause);
    } finally {
      cancelling.current = false;
      if (live.current) setBusy(false);
    }
  }

  const amount = formatPrice(order.amountGrosze, order.currency, locale);
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.back}>
        <Button
          kind="link"
          label={`‹ ${t.bonuses.tab}`}
          a11yLabel={t.bonuses.tab}
          onPress={onBack}
        />
      </View>
      {voucher ? (
        <>
          <View role="status" style={{ alignItems: 'center', gap: 8 }}>
            <View aria-hidden style={styles.check}>
              <View style={styles.tick} />
            </View>
            <Heading centered>{words.ready}</Heading>
            <Text style={[styles.muted, { textAlign: 'center' }]}>
              {voucher.gift && voucher.canGive
                ? fill(words.paidGift, { name: voucher.gift.to })
                : words.paidSelf}
            </Text>
          </View>
          <GiftCard
            locale={locale}
            salonName={voucher.salonName}
            amountGrosze={voucher.amountGrosze}
            currency={voucher.currency}
            gift={voucher.gift}
            code={voucher.code}
            validUntil={voucher.validUntil}
            neverExpires={voucher.neverExpires}
          />
          <ShareVoucher voucher={voucher} locale={locale} />
        </>
      ) : gone ? (
        <Text role="status" style={styles.note}>
          {words.gone}
        </Text>
      ) : (
        <>
          <View style={{ gap: 4 }}>
            <Heading>{words.waiting}</Heading>
            <Text style={styles.muted}>{words.showScreen}</Text>
          </View>
          <WaitingCard centered>
            <Text style={[styles.muted, styles.center]}>{order.salonName}</Text>
            <Text style={[styles.amount, styles.center]}>{amount}</Text>
            <Text style={[styles.muted, styles.center, { marginTop: 10 }]}>{words.number}</Text>
            <Text
              accessibilityLabel={String(order.number).split('').join(' ')}
              style={styles.number}
            >
              {order.number}
            </Text>
          </WaitingCard>
          <Text style={styles.note}>{waysToPay(words.payHint, order.currency)}</Text>
          <Text style={styles.note}>
            {fill(words.kept, { date: voucherDay(order.expiresDate, locale) })}
          </Text>
          {failure ? <ErrorText>{errorText(failure, t)}</ErrorText> : null}
          {asking ? (
            <View role="alertdialog" aria-label={words.cancelAsk} style={{ gap: 10 }}>
              <Text style={styles.ask}>{words.cancelAsk}</Text>
              <Button label={words.cancelYes} busy={busy} onPress={() => void cancel()} />
              <Button
                kind="secondary"
                label={words.cancelNo}
                disabled={busy}
                onPress={() => {
                  setAsking(false);
                  setFailure(null);
                }}
              />
            </View>
          ) : (
            <Button kind="secondary" label={words.cancel} onPress={() => setAsking(true)} />
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, paddingBottom: 48, gap: 16 },
  back: { alignItems: 'flex-start', marginLeft: -8, marginBottom: -12 },
  muted: { ...wrapText, color: colors.muted, fontSize: 15 },
  center: { textAlign: 'center' },
  amount: { ...wrapText, color: colors.ink, fontSize: 38, fontWeight: '800' },
  number: {
    ...wrapText,
    maxWidth: '100%',
    textAlign: 'center',
    color: colors.ink,
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: 6,
  },
  note: {
    ...wrapText,
    backgroundColor: colors.soft,
    borderRadius: 14,
    padding: 14,
    color: colors.silverText,
    fontSize: 15,
  },
  ask: { ...wrapText, color: colors.ink, fontSize: 17, fontWeight: '700' },
  check: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tick: {
    width: 22,
    height: 12,
    borderLeftWidth: 3,
    borderBottomWidth: 3,
    borderColor: colors.card,
    marginTop: -6,
    transform: [{ rotate: '-45deg' }],
  },
}));
