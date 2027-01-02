import { wrapText } from './profile/text';
import { useBatchedRows } from './useBatchedRows';
import { ProfileEmpty } from './ProfileEmpty';
import { TierBadge } from '../TierBadge';
import { useLargeText } from './useLargeText';
import { memo, useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import type { ClientApi, ClientLoyaltyCard, Locale } from '../api';
import {
  type BonusAccount,
  bonusAccounts,
  bonusMoney,
  couponLastDay,
  extraBadge,
  extraText,
  formatDate,
  rewardText,
  tierText,
} from '../bonus';
import { fill, type Dictionary } from '../i18n';
import { formatPercent } from '../format';
import { Button, Card, colors } from '../ui';
import { ReferralCard } from './ReferralCard';
import { BirthdayRow } from './BirthdayRow';
import { WalletProgress } from './WalletProgress';
import { walletWords } from './walletWords';
import { themedStyles, useTheme } from '../theme';

/** "Portfel" → "Bonusy": balances, legacy coupons and transactions by salon. */
export const BonusesView = memo(function BonusesView(props: {
  t: Dictionary;
  locale: Locale;
  items: ClientLoyaltyCard[];
  /** "Book": the salon's booking in the app. */
  onBook: (slug: string, name: string) => void;
  /** "Mój dzień urodzin": the signed-in client's own birthday, once for all salons. */
  birthday?: { api: ClientApi; person: { id: string; birthday?: string | null } };
}) {
  useTheme();
  const { t, locale } = props;
  const items = Array.isArray(props.items)
    ? props.items.filter(
        (card) =>
          card?.organization?.id &&
          typeof card.organization.name === 'string' &&
          card.organization.name.trim(),
      )
    : [];
  return (
    <View style={{ gap: 16 }}>
      {items.length === 0 && <ProfileEmpty message={t.bonuses.empty} action={t.catalog.title} />}
      <CouponHint
        t={t}
        visible={items.some(
          (card) => Array.isArray(card.coupons) && card.coupons.some((c) => c?.id),
        )}
      />
      {items.map((card) => (
        <BonusCard
          key={card.organization.id}
          t={t}
          locale={locale}
          card={card}
          onBook={props.onBook}
        />
      ))}
      <Text style={styles.muted}>{t.bonuses.appOnly}</Text>
      {props.birthday ? (
        <BirthdayRow
          api={props.birthday.api}
          t={t}
          locale={locale}
          person={props.birthday.person}
        />
      ) : null}
    </View>
  );
});

function CouponHint({ t, visible }: { t: Dictionary; visible: boolean }) {
  const [showCouponHint, setShowCouponHint] = useState(false);
  if (!visible) return null;
  return (
    <View>
      <View style={{ alignSelf: 'flex-start', minWidth: 44 }}>
        <Button
          kind="link"
          label="ⓘ"
          a11yLabel={t.bonuses.coupons}
          expanded={showCouponHint}
          onPress={() => setShowCouponHint((open) => !open)}
        />
      </View>
      {showCouponHint && <Text style={styles.muted}>{t.bonuses.couponHint}</Text>}
    </View>
  );
}

const BonusCard = memo(function BonusCard({
  t,
  locale,
  card,
  onBook,
}: {
  t: Dictionary;
  locale: Locale;
  card: ClientLoyaltyCard;
  onBook: (slug: string, name: string) => void;
}) {
  useTheme();
  const large = useLargeText();
  const name = card.tier?.current?.name;
  const level = card.enabled && typeof name === 'string' && name.trim();
  const tier = card.tier?.current && !level ? null : tierText(t, card, locale);
  const coupons = Array.isArray(card.coupons) ? card.coupons.filter((c) => c?.id) : [];

  return (
    <View role="region" aria-label={card.organization.name}>
      <Card>
        <View style={large ? { gap: 8 } : { flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text role="heading" aria-level={2} style={[styles.salon, !large && { flex: 1 }]}>
            {card.organization.name}
          </Text>
          {card.enabled && !large ? (
            <TierBadge t={t} tier={card.tier} />
          ) : large && level && tier ? (
            <Text
              accessibilityLabel={tier.title}
              style={[styles.badge, card.tier?.next ? styles.silver : styles.top]}
            >
              {card.tier?.next ? level : '★ ' + level}
            </Text>
          ) : null}
        </View>
        {bonusAccounts(card).map((account, i, all) => (
          <View key={account.currency}>
            <Text style={styles.balance}>
              {bonusMoney(account.balance, locale, false, account.currency)}
            </Text>
            {card.enabled ? (
              <Spending
                card={card}
                account={account}
                rules={i === all.length - 1}
                locale={locale}
              />
            ) : null}
          </View>
        ))}
        {card.enabled ? null : <Text style={styles.muted}>{t.bonuses.programOff}</Text>}

        {coupons.length ? (
          <View style={{ gap: 6, marginTop: 10 }}>
            <Text role="heading" aria-level={3} style={styles.section}>
              {t.bonuses.coupons}
            </Text>
            <View role="list" aria-label={t.bonuses.coupons}>
              {coupons.map((c) => (
                <View key={c.id} role="listitem" style={styles.row}>
                  <View style={styles.description}>
                    <Text style={styles.strong}>
                      <Text selectable style={styles.code}>
                        {c.code}
                      </Text>{' '}
                      · {c.name}
                    </Text>
                    <Text style={styles.muted}>
                      {rewardText(t, c)}
                      {Array.isArray(c.serviceNames) && c.serviceNames.length
                        ? ` · ${fill(t.bonuses.onlyFor, { services: c.serviceNames.join(', ') })}`
                        : ''}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', maxWidth: '100%', marginLeft: 'auto' }}>
                    <CouponStatus coupon={c} t={t} />
                    {c.expiresAt ? (
                      <Text style={styles.muted}>
                        {fill(t.bonuses.validUntil, { date: couponLastDay(c.expiresAt, locale) })}
                      </Text>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {card.enabled ? (
          <View style={{ gap: 8, marginTop: 4 }}>
            {tier ? (
              <View>
                <Text style={styles.text}>{tier.title}</Text>
                <Text style={styles.muted}>{tier.detail}</Text>
              </View>
            ) : null}
            {Array.isArray(card.bonuses) && card.bonuses.some((b) => b?.name) && (
              <BonusDetails t={t} card={card} locale={locale} />
            )}
          </View>
        ) : null}

        <BonusHistory card={card} t={t} locale={locale} />

        {card.bookingSlug ? (
          <View style={{ marginTop: 10 }}>
            <Button
              kind="secondary"
              label={t.bonuses.book}
              a11yLabel={`${t.bonuses.book}: ${card.organization.name}`}
              onPress={() => onBook(card.bookingSlug as string, card.organization.name)}
            />
          </View>
        ) : null}
      </Card>
      <ReferralCard card={card} locale={locale} />
    </View>
  );
});

/** May the bonuses be used now, how much is missing, and the salon's own two percentages. */
function Spending({
  card,
  account,
  rules: showRules,
  locale,
}: {
  card: ClientLoyaltyCard;
  account: BonusAccount;
  /** The percentages are the same for every currency: said once, under the last balance. */
  rules: boolean;
  locale: Locale;
}) {
  const words = walletWords[locale];
  const { spending, earning } = card;
  const money = (amount: number) => bonusMoney(amount, locale, false, account.currency);
  // Older answers have no rules: then nothing is said about them.
  const back = earning?.cashbackPercent ?? 0;
  const share = spending?.percent ?? 0;
  const rules = [
    back > 0 &&
      fill(earning.cashbackVaries ? words.earnUsually : words.earn, {
        percent: formatPercent(back, locale),
      }),
    share > 0 && fill(words.spend, { percent: formatPercent(share, locale) }),
    share > 0 && spending?.partly && words.partly,
  ].filter(Boolean);
  return (
    <>
      {spending && share > 0 && account.missing && account.missing > 0 ? (
        <View style={{ gap: 10 }}>
          <Text style={styles.muted}>
            {fill(words.missing, { amount: money(account.missing) })}
          </Text>
          <WalletProgress
            value={account.balance}
            total={spending.minimumBalance}
            label={fill(words.progress, {
              amount: money(account.balance),
              total: money(spending.minimumBalance),
            })}
          />
        </View>
      ) : spending && account.missing === 0 && share > 0 && account.balance > 0 ? (
        <Text style={styles.muted}>{words.canSpend}</Text>
      ) : null}
      {showRules && rules.length ? <Text style={styles.rules}>{rules.join(' ')}</Text> : null}
    </>
  );
}

/** Newest first over all balances, each line in its own currency. */
function bonusHistory(card: ClientLoyaltyCard) {
  const rows = bonusAccounts(card).flatMap(({ history, currency }) =>
    (Array.isArray(history) ? history : [])
      .filter((entry) => entry?.id)
      .map((entry) => ({ entry, currency })),
  );
  return Array.isArray(card.accounts) && card.accounts.length > 1
    ? rows.sort((a, b) => Date.parse(b.entry.createdAt) - Date.parse(a.entry.createdAt))
    : rows;
}

function CouponStatus({
  coupon,
  t,
}: {
  coupon: ClientLoyaltyCard['coupons'][number];
  t: Dictionary;
}) {
  const expiry =
    coupon.status === 'active' && coupon.expiresAt ? Date.parse(coupon.expiresAt) : NaN;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!(expiry > now)) return;
    // Long-lived coupons can exceed the maximum signed 32-bit timer delay.
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(expiry - Date.now(), 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [expiry, now]);
  return (
    <Text style={styles.text}>{t.bonuses.coupon[expiry <= now ? 'expired' : coupon.status]}</Text>
  );
}

function BonusHistory({
  card,
  t,
  locale,
}: {
  card: ClientLoyaltyCard;
  t: Dictionary;
  locale: Locale;
}) {
  const [showHistory, setShowHistory] = useState(false);
  if (!bonusHistory(card).length) return null;
  const label = showHistory ? t.bonuses.hideHistory : t.bonuses.showHistory;
  return (
    <View style={{ gap: 6, marginTop: 10 }}>
      <Button
        kind="link"
        label={label}
        a11yLabel={Platform.OS === 'web' ? undefined : `${label}: ${card.organization.name}`}
        expanded={showHistory}
        onPress={() => setShowHistory((v) => !v)}
      />
      {showHistory ? (
        <>
          <View role="list" aria-label={t.bonuses.history}>
            <HistoryRows card={card} t={t} locale={locale} />
          </View>
          <Text style={styles.muted}>
            {fill(t.bonuses.lifetime, {
              count: bonusAccounts(card)
                .map((a) => bonusMoney(a.lifetimeEarned, locale, false, a.currency))
                .join(' · '),
            })}
          </Text>
        </>
      ) : null}
    </View>
  );
}

function HistoryRows({
  card,
  t,
  locale,
}: {
  card: ClientLoyaltyCard;
  t: Dictionary;
  locale: Locale;
}) {
  return useBatchedRows(bonusHistory(card)).map(({ entry, currency }) => (
    <HistoryRow key={entry.id} entry={entry} currency={currency} t={t} locale={locale} />
  ));
}

const HistoryRow = memo(function HistoryRow({
  entry: h,
  currency,
  t,
  locale,
}: {
  entry: ClientLoyaltyCard['history'][number];
  currency: string;
  t: Dictionary;
  locale: Locale;
}) {
  useTheme();
  return (
    <View role="listitem" style={styles.row}>
      <View style={styles.description}>
        <Text style={styles.text}>
          {t.bonuses.type[h.type]}
          {h.serviceName ? ` · ${h.serviceName}` : ''}
        </Text>
        <Text style={styles.muted}>
          {formatDate(h.createdAt, locale)}
          {h.expiresAt && h.points > 0
            ? ` · ${fill(t.bonuses.validUntil, { date: formatDate(h.expiresAt, locale) })}`
            : ''}
        </Text>
      </View>
      <Text style={[styles.strong, { maxWidth: '100%' }]}>
        {bonusMoney(h.points, locale, true, currency)}
      </Text>
    </View>
  );
});

function BonusDetails({
  t,
  card,
  locale,
}: {
  t: Dictionary;
  card: ClientLoyaltyCard;
  locale: Locale;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <Button
        kind="link"
        label={`${t.catalog.more} ${expanded ? '▾' : '▸'}`}
        a11yLabel={
          Platform.OS === 'web' ? t.catalog.more : `${t.catalog.more}: ${card.organization.name}`
        }
        expanded={expanded}
        onPress={() => setExpanded((open) => !open)}
      />
      {expanded ? (
        <View style={{ gap: 6, marginTop: 6 }}>
          <Text role="heading" aria-level={3} style={styles.section}>
            {t.bonuses.extraTitle}
          </Text>
          <View role="list" aria-label={`${t.bonuses.extraTitle}: ${card.organization.name}`}>
            {card.bonuses
              .filter((b) => b?.name)
              .map((b, i) => (
                <View key={i} role="listitem" style={styles.row}>
                  <View style={styles.description}>
                    <Text style={styles.strong}>{b.name}</Text>
                    <Text style={styles.muted}>{extraText(t, b, locale)}</Text>
                  </View>
                  <Text style={[styles.chip, styles.chipReady]}>
                    {extraBadge(b, locale, ...bonusAccounts(card).map((a) => a.currency))}
                  </Text>
                </View>
              ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  badge: {
    alignSelf: 'flex-start',
    ...wrapText,
    maxWidth: '100%',
    overflow: 'hidden',
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
    fontSize: 12,
    fontWeight: '700',
  },
  top: { backgroundColor: colors.ink, borderColor: colors.ink, color: colors.card },
  silver: {
    backgroundColor: colors.silver,
    borderColor: colors.silverBorder,
    color: colors.silverText,
    backgroundImage: `linear-gradient(135deg, ${colors.silverEdge}, ${colors.silverHighlight}, ${colors.silverEdge})`,
  },
  salon: {
    ...wrapText,
    fontSize: 19,
    fontWeight: '700',
    color: colors.ink,
  },
  balance: { ...wrapText, fontSize: 34, fontWeight: '800', color: colors.ink },
  rules: {
    ...wrapText,
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.background,
    color: colors.muted,
    fontSize: 14,
    lineHeight: 20,
  },
  section: { fontSize: 15, fontWeight: '700', color: colors.ink },
  text: { ...wrapText, color: colors.ink, fontSize: 15, lineHeight: 21 },
  strong: { ...wrapText, color: colors.ink, fontSize: 15, fontWeight: '600' },
  muted: { ...wrapText, color: colors.muted, fontSize: 14, lineHeight: 20 },
  description: { flexBasis: 140, flexGrow: 1, flexShrink: 1 },
  row: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  code: { fontFamily: 'monospace', fontWeight: '700', letterSpacing: 1 },
  chip: {
    ...wrapText,
    maxWidth: '100%',
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    textAlign: 'center',
  },
  chipReady: {
    color: colors.success,
    borderColor: colors.successBorder,
    backgroundColor: colors.successSurface,
  },
}));
