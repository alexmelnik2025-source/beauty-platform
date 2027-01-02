import { wrapText } from './profile/text';
import { useBatchedRows } from './useBatchedRows';
import { ProfileEmpty } from './ProfileEmpty';
import { TierBadge } from '../TierBadge';
import { useLargeText } from './useLargeText';
import { memo, useEffect, useState, type ReactNode } from 'react';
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
  historyMonths,
  type HistoryFilter,
  walletSalons,
  type WalletPage,
  rewardText,
  tierText,
} from '../bonus';
import { fill, type Dictionary } from '../i18n';
import { formatPercent } from '../format';
import { referralDay } from '../referral';
import { Button, Card, colors, Pressable } from '../ui';
import { LevelPage } from './LevelPage';
import { ReferralCard } from './ReferralCard';
import { BirthdayRow } from './BirthdayRow';
import { WalletProgress } from './WalletProgress';
import { walletWords } from './walletWords';
import { themedStyles, useBranded, useTheme } from '../theme';

/** Bonuses that go off within this many days are said already in the list of salons. */
const SOON_DAYS = 30;

/**
 * "Portfel" → "Bonusy" (owner 02.01.2027, docs/vibni/bonusy-1-koshelek.png): a card of every salon
 * in its own colour and what goes off soon; a salon opens its page, and there the history. With one
 * salon there is nothing to choose, so its page is the wallet.
 */
export const BonusesView = memo(function BonusesView(props: {
  t: Dictionary;
  locale: Locale;
  items: ClientLoyaltyCard[];
  /** "Book": the salon's booking in the app. */
  onBook: (slug: string, name: string) => void;
  /** The open page, when the screen around draws its title and the way back. */
  page?: WalletPage | null;
  onPage?: (page: WalletPage | null) => void;
  /** A visit from the history or the one that keeps some of the bonuses. */
  onOpenVisit?: (id: string) => void;
  /** "Mój dzień urodzin": the signed-in client's own birthday, once for all salons. */
  birthday?: { api: ClientApi; person: { id: string; birthday?: string | null } };
}) {
  useTheme();
  const { t, locale, onOpenVisit } = props;
  const [ownPage, setOwnPage] = useState<WalletPage | null>(null);
  const page = props.onPage ? props.page : ownPage;
  const open = props.onPage ?? setOwnPage;
  const items = walletSalons(props.items);
  const chosen =
    items.find((card) => card.organization.id === page?.organizationId) ??
    (items.length === 1 ? items[0] : undefined);
  if (chosen && page?.history)
    return <BonusHistory card={chosen} t={t} locale={locale} onOpenVisit={onOpenVisit} />;
  if (chosen?.tier && chosen.tiers?.length && page?.level)
    return <LevelPage card={chosen} t={t} locale={locale} />;
  const salon = chosen ? (
    <BonusCard
      key={chosen.organization.id}
      t={t}
      locale={locale}
      card={chosen}
      onBook={props.onBook}
      onHistory={() => open({ organizationId: chosen.organization.id, history: true })}
      onLevel={() => open({ organizationId: chosen.organization.id, level: true })}
      onOpenVisit={onOpenVisit}
    />
  ) : null;
  if (salon && items.length > 1) return salon;
  return (
    <View style={{ gap: 16 }}>
      {items.length === 0 && <ProfileEmpty message={t.bonuses.empty} action={t.catalog.title} />}
      {salon ??
        items.map((card) => (
          <SalonRow
            key={card.organization.id}
            t={t}
            locale={locale}
            card={card}
            onOpen={() => open({ organizationId: card.organization.id })}
          />
        ))}
      {salon
        ? null
        : items.map((card) => (
            <ExpiringSoon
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

/** The card in the salon's colour: its name, the client's tier and the balances. */
function SalonFace({
  card,
  t,
  locale,
  children,
}: {
  card: ClientLoyaltyCard;
  t: Dictionary;
  locale: Locale;
  children?: ReactNode;
}) {
  const sheet = useBranded(styles, card.brandColor);
  const large = useLargeText();
  return (
    <View style={sheet.face}>
      <View style={large ? { gap: 8 } : { flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text role="heading" aria-level={2} style={[sheet.faceName, !large && { flex: 1 }]}>
          {card.organization.name}
        </Text>
        {card.enabled ? (
          <TierBadge t={t} tier={card.tier} color={sheet.faceName.color as string} />
        ) : null}
      </View>
      <View>
        {bonusAccounts(card).map((account) => (
          <Text key={account.currency} style={sheet.faceBalance}>
            {bonusMoney(account.balance, locale, false, account.currency)}
          </Text>
        ))}
        {children ? <Text style={sheet.faceText}>{children}</Text> : null}
      </View>
    </View>
  );
}

/** A salon in the list. */
function SalonRow({
  card,
  t,
  locale,
  onOpen,
}: {
  card: ClientLoyaltyCard;
  t: Dictionary;
  locale: Locale;
  onOpen: () => void;
}) {
  const words = walletWords[locale];
  const share = card.spending?.percent ?? 0;
  const [first] = bonusAccounts(card);
  const coupons = (Array.isArray(card.coupons) ? card.coupons : []).filter(
    (c) => c?.id && c.status === 'active',
  ).length;
  const lines = [
    !card.enabled
      ? t.bonuses.programOff
      : share > 0 && first!.missing
        ? fill(words.missing, {
            amount: bonusMoney(first!.missing, locale, false, first!.currency),
          })
        : share > 0
          ? fill(words.spend, { percent: formatPercent(share, locale) })
          : '',
    coupons ? `${t.bonuses.coupons}: ${coupons}` : '',
  ].filter(Boolean);
  return (
    <View role="region" aria-label={card.organization.name}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          card.organization.name,
          ...bonusAccounts(card).map((a) => bonusMoney(a.balance, locale, false, a.currency)),
          ...lines,
        ].join(', ')}
        onPress={onOpen}
      >
        <SalonFace card={card} t={t} locale={locale}>
          {lines.join('\n')}
        </SalonFace>
      </Pressable>
    </View>
  );
}

/** "12 zł wygasa 10 stycznia" under the salons, with the way to use it. */
function ExpiringSoon({
  card,
  t,
  locale,
  onBook,
}: {
  card: ClientLoyaltyCard;
  t: Dictionary;
  locale: Locale;
  onBook: (slug: string, name: string) => void;
}) {
  const until = new Date(Date.now() + SOON_DAYS * 86_400_000).toISOString().slice(0, 10);
  const soon = bonusAccounts(card).filter((a) => a.expiring && a.expiring.date <= until);
  if (!card.enabled || !soon.length) return null;
  return (
    <Card>
      <View style={[styles.row, styles.first]}>
        <View style={styles.description}>
          {soon.map((a) => (
            <Text key={a.currency} style={styles.strong}>
              {fill(walletWords[locale].expires, {
                amount: bonusMoney(a.expiring!.amount, locale, false, a.currency),
                date: referralDay(a.expiring!.date, locale),
              })}
            </Text>
          ))}
          <Text style={styles.muted}>{card.organization.name}</Text>
        </View>
        {card.bookingSlug ? (
          <Button
            kind="link"
            label={t.bonuses.book}
            a11yLabel={`${t.bonuses.book}: ${card.organization.name}`}
            onPress={() => onBook(card.bookingSlug as string, card.organization.name)}
          />
        ) : null}
      </View>
    </Card>
  );
}

/** What the coming visits keep, and what goes off next. */
function Dates({
  card,
  locale,
  onOpenVisit,
}: {
  card: ClientLoyaltyCard;
  locale: Locale;
  onOpenVisit?: (id: string) => void;
}) {
  const words = walletWords[locale];
  const rows = bonusAccounts(card).flatMap(({ currency, reserved, reservedFor, expiring }) => {
    const money = (amount: number) => bonusMoney(amount, locale, false, currency);
    const visits = reserved ? (reservedFor ?? []) : [];
    return [
      ...visits.map((visit) => (
        <WalletRow
          key={visit.appointmentId}
          title={words.reserved}
          detail={[
            fill(words.reservedFor, { date: referralDay(visit.date, locale) }),
            visit.serviceName,
          ].join(' · ')}
          value={money(visit.amount)}
          onPress={onOpenVisit && (() => onOpenVisit(visit.appointmentId))}
        />
      )),
      // Reserved, but the visit is not on the list (an older answer).
      reserved && !visits.length ? (
        <WalletRow key={`${currency} reserved`} title={words.reserved} value={money(reserved)} />
      ) : null,
      expiring ? (
        <WalletRow
          key={`${currency} expiring`}
          title={words.expiring}
          detail={referralDay(expiring.date, locale)}
          value={money(expiring.amount)}
        />
      ) : null,
    ].filter(Boolean);
  });
  return rows.length ? <View testID="wallet-dates">{rows}</View> : null;
}

function WalletRow({
  title,
  detail,
  value,
  onPress,
}: {
  title: string;
  detail?: string;
  value: string;
  onPress?: () => void;
}) {
  const content = (
    <>
      <View style={styles.description}>
        <Text style={styles.strong}>{title}</Text>
        {detail ? <Text style={styles.muted}>{detail}</Text> : null}
      </View>
      <Text style={[styles.strong, { maxWidth: '100%' }]}>{value}</Text>
    </>
  );
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, detail, value].filter(Boolean).join(', ')}
      onPress={onPress}
      style={styles.row}
    >
      {content}
      <Text aria-hidden style={styles.chevron}>
        ›
      </Text>
    </Pressable>
  ) : (
    <View style={styles.row}>{content}</View>
  );
}

function CouponHint({ t }: { t: Dictionary }) {
  const [showCouponHint, setShowCouponHint] = useState(false);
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
  onHistory,
  onLevel,
  onOpenVisit,
}: {
  t: Dictionary;
  locale: Locale;
  card: ClientLoyaltyCard;
  onBook: (slug: string, name: string) => void;
  onHistory: () => void;
  onLevel: () => void;
  onOpenVisit?: (id: string) => void;
}) {
  useTheme();
  const name = card.tier?.current?.name;
  const level = card.enabled && typeof name === 'string' && name.trim();
  const tier = card.tier?.current && !level ? null : tierText(t, card, locale);
  const coupons = Array.isArray(card.coupons) ? card.coupons.filter((c) => c?.id) : [];

  return (
    <View role="region" aria-label={card.organization.name} style={{ gap: 12 }}>
      <SalonFace card={card} t={t} locale={locale} />
      <Card>
        {card.enabled
          ? bonusAccounts(card).map((account, i, all) => (
              <Spending
                key={account.currency}
                card={card}
                account={account}
                rules={i === all.length - 1}
                locale={locale}
              />
            ))
          : null}
        <Dates card={card} locale={locale} onOpenVisit={onOpenVisit} />
        {card.enabled && card.tier && card.tiers?.length ? (
          <WalletRow
            title={walletWords[locale].levelRow}
            detail={tierText(t, card, locale)?.detail}
            value={card.tier.current?.name ?? '—'}
            onPress={onLevel}
          />
        ) : null}
        {card.enabled ? null : <Text style={styles.muted}>{t.bonuses.programOff}</Text>}

        {coupons.length ? (
          <View style={{ gap: 6, marginTop: 10 }}>
            <Text role="heading" aria-level={3} style={styles.section}>
              {t.bonuses.coupons}
            </Text>
            <CouponHint t={t} />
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

        {bonusHistory(card).length ? (
          <View style={{ marginTop: 10 }}>
            <Button
              kind="link"
              label={t.bonuses.showHistory}
              a11yLabel={
                Platform.OS === 'web'
                  ? undefined
                  : `${t.bonuses.showHistory}: ${card.organization.name}`
              }
              onPress={onHistory}
            />
          </View>
        ) : null}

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

/** "Historia bonusów" (bonusy-3-istoriya-oplata.png): by month, all, received or spent. */
function BonusHistory({
  card,
  t,
  locale,
  onOpenVisit,
}: {
  card: ClientLoyaltyCard;
  t: Dictionary;
  locale: Locale;
  onOpenVisit?: (id: string) => void;
}) {
  const words = walletWords[locale];
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const rows = useBatchedRows(
    bonusHistory(card).filter(
      ({ entry }) =>
        filter === 'all' || (filter === 'received' ? entry.points > 0 : entry.points < 0),
    ),
  );
  const opens = !!onOpenVisit && rows.some(({ entry }) => entry.appointmentId);
  return (
    <View role="region" aria-label={t.bonuses.history} style={{ gap: 12 }}>
      <View role="group" aria-label={t.bonuses.history} style={styles.filters}>
        {(['all', 'received', 'spent'] as const).map((key) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={words[key]}
            accessibilityState={{ selected: filter === key }}
            aria-pressed={filter === key}
            onPress={() => setFilter(key)}
            style={[styles.filter, filter === key && styles.filterOn]}
          >
            <Text style={[styles.filterText, filter === key && { color: colors.onAccent }]}>
              {words[key]}
            </Text>
          </Pressable>
        ))}
      </View>
      {historyMonths(rows, locale).map(({ month, rows: entries }) => (
        <View key={month} style={{ gap: 8 }}>
          <Text role="heading" aria-level={2} style={styles.section}>
            {month}
          </Text>
          <Card>
            <View role="list" aria-label={month}>
              {entries.map(({ entry, currency }, i) => (
                <HistoryRow
                  key={entry.id}
                  first={!i}
                  entry={entry}
                  currency={currency}
                  t={t}
                  locale={locale}
                  onOpenVisit={onOpenVisit}
                />
              ))}
            </View>
          </Card>
        </View>
      ))}
      {rows.length ? null : <Text style={styles.muted}>{words.noEntries}</Text>}
      {opens ? <Text style={styles.muted}>{words.tapVisit}</Text> : null}
      <Text style={styles.muted}>
        {fill(t.bonuses.lifetime, {
          count: bonusAccounts(card)
            .map((a) => bonusMoney(a.lifetimeEarned, locale, false, a.currency))
            .join(' · '),
        })}
      </Text>
    </View>
  );
}

const HistoryRow = memo(function HistoryRow({
  entry: h,
  first,
  currency,
  t,
  locale,
  onOpenVisit,
}: {
  entry: ClientLoyaltyCard['history'][number];
  /** At the top of its card: no line above it. */
  first: boolean;
  currency: string;
  t: Dictionary;
  locale: Locale;
  onOpenVisit?: (id: string) => void;
}) {
  useTheme();
  const visitId = onOpenVisit && h.appointmentId;
  const title = `${t.bonuses.type[h.type]}${h.serviceName ? ` · ${h.serviceName}` : ''}`;
  const detail = `${formatDate(h.createdAt, locale)}${
    h.expiresAt && h.points > 0
      ? ` · ${fill(t.bonuses.validUntil, { date: formatDate(h.expiresAt, locale) })}`
      : ''
  }`;
  const amount = bonusMoney(h.points, locale, true, currency);
  const content = (
    <>
      <View style={styles.description}>
        <Text style={styles.text}>{title}</Text>
        <Text style={styles.muted}>{detail}</Text>
      </View>
      <Text style={[styles.strong, { maxWidth: '100%' }]}>{amount}</Text>
    </>
  );
  return (
    <View role="listitem" style={visitId ? undefined : [styles.row, first && styles.first]}>
      {visitId ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${title}, ${detail}, ${amount}`}
          onPress={() => onOpenVisit(visitId)}
          style={[styles.row, first && styles.first]}
        >
          {content}
        </Pressable>
      ) : (
        content
      )}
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
  first: { borderTopWidth: 0, paddingTop: 0 },
  face: {
    minHeight: 138,
    justifyContent: 'space-between',
    gap: 20,
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.edge ?? colors.accent,
    backgroundColor: colors.accent,
  },
  faceName: { ...wrapText, fontSize: 18, fontWeight: '700', color: colors.onAccent },
  faceBalance: { ...wrapText, fontSize: 30, fontWeight: '800', color: colors.onAccent },
  faceText: { ...wrapText, fontSize: 14, lineHeight: 20, color: colors.onAccent },
  chevron: { fontSize: 20, color: colors.muted },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filter: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  filterOn: { backgroundColor: colors.accent, borderColor: colors.edge ?? colors.accent },
  filterText: { ...wrapText, fontSize: 15, fontWeight: '600', color: colors.ink },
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
