import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { ClientVoucher, Locale } from '../../api';
import { formatPrice, parseInstant } from '../../format';
import { DICTIONARIES, fill } from '../../i18n';
import { colors } from '../../ui';
import { spacedCode, voucherDay } from '../../voucherBuy';
import { compactVoucherCode } from '../../voucherCode';
import { wrapText } from '../profile/text';
import { buyWords } from './buyWords';
import { usCardWords } from './usCardWords';
import { themedStyles } from '../../theme';

export function voucherText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function isVoucherAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function voucherExpiry(value?: string | null) {
  return typeof value === 'string' && Number.isFinite(parseInstant(`${value}T00:00:00Z`))
    ? value
    : null;
}

/** The black card: a preview while buying, and the finished card with its code. */
export function GiftCard(props: {
  locale: Locale;
  salonName: string;
  amountGrosze: number | null;
  currency: string;
  gift?: ClientVoucher['gift'];
  code?: string;
  validUntil?: string | null;
  neverExpires?: boolean;
}) {
  const { locale, gift } = props;
  const code = compactVoucherCode(voucherText(props.code));
  const validUntil = voucherExpiry(props.validUntil);
  const message = voucherText(gift?.message);
  const words = buyWords[locale];
  const name = voucherText(gift?.to);
  const from = voucherText(gift?.from);
  return (
    <View style={styles.card}>
      <Text style={styles.quiet}>{name ? fill(words.forName, { name }) : words.gift}</Text>
      <Text style={styles.amount}>
        {!isVoucherAmount(props.amountGrosze)
          ? '—'
          : formatPrice(props.amountGrosze, props.currency, locale)}
      </Text>
      {message ? <Text style={styles.wish}>{message}</Text> : null}
      {code ? (
        <>
          <View style={styles.cut} />
          <Text
            selectable
            accessibilityLabel={`${DICTIONARIES[locale].voucherCheck.code} ${code.split('').join(' ')}`}
            style={styles.code}
          >
            {spacedCode(code)}
          </Text>
        </>
      ) : null}
      <Text style={gift || code ? styles.quiet : styles.salon}>
        {[
          voucherText(props.salonName),
          code
            ? validUntil
              ? fill(words.until, { date: voucherDay(validUntil, locale) })
              : props.neverExpires && usCardWords[locale].noExpiration
            : from && fill(words.fromName, { name: from }),
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
    </View>
  );
}

/** The white dashed card of a voucher that is not paid for yet. */
export function WaitingCard(props: { children: ReactNode; centered?: boolean }) {
  return (
    <View style={[styles.waiting, props.centered && { alignItems: 'center' }]}>
      {props.children}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: { backgroundColor: colors.hero, borderRadius: 18, padding: 18, gap: 10 },
  quiet: { ...wrapText, color: colors.heroNote, fontSize: 14 },
  amount: { ...wrapText, color: colors.onHero, fontSize: 36, fontWeight: '800' },
  wish: { ...wrapText, color: colors.onHero, fontSize: 15 },
  salon: { ...wrapText, color: colors.onHero, fontSize: 15, fontWeight: '700' },
  cut: {
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.heroTrack,
    marginVertical: 4,
  },
  code: { ...wrapText, color: colors.onHero, fontSize: 24, fontWeight: '700', letterSpacing: 2 },
  waiting: {
    backgroundColor: colors.card,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.ink,
    borderRadius: 18,
    padding: 18,
    gap: 6,
  },
}));
