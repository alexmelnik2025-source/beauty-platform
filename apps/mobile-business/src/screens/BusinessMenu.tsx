import type { ReactNode } from 'react';
import { useTabPage } from '../tabPage';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import { businessMenuSections, businessMenuTitles, type businessMenuAccess } from '../businessMenu';
import { fill } from '../i18n';
import type { Dictionary } from '../i18n';
import { clientInitials } from '../clients';
import { badge } from '../notifications';
import { Button, Card, colors, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { MenuBookingLink } from './BookingLinkScreen';
import { lookWords } from '../locales/lookWords';
import { LanguagePicker } from './LanguagePicker';
import { themedStyles } from '../theme';

export type MenuDestination =
  | 'team'
  | 'schedule'
  | 'analysis'
  | 'services'
  | 'myClients'
  | 'myWaitlist'
  | 'myLink'
  | 'shop'
  | 'link'
  | 'guard'
  | 'happy'
  | 'vouchers'
  | 'loyalty'
  | 'waitlist'
  | 'reviews'
  | 'reports'
  | 'history'
  | 'messages'
  | 'settings'
  | 'look'
  | 'brand'
  | 'orders'
  | 'profile'
  | 'changeSalon'
  | 'bell';

export function BusinessMenu({
  t,
  locale,
  onLocale,
  localeError,
  api,
  salon,
  salonName,
  personName,
  waiting = 0,
  access,
  hasProfile,
  canChangeSalon,
  unread,
  open,
  onSignOut,
}: {
  t: Dictionary;
  api: BusinessApi;
  salon: SalonChoice;
  salonName: string;
  /** The specialist's own name; shown instead of the salon's. */
  personName?: string;
  /** How many clients wait for this specialist. */
  waiting?: number;
  locale: Locale;
  localeError?: string;
  onLocale: (locale: Locale) => void;
  access: ReturnType<typeof businessMenuAccess>;
  hasProfile: boolean;
  canChangeSalon: boolean;
  unread: number;
  open: (destination: MenuDestination) => void;
  onSignOut: () => void;
}) {
  const active = useTabPage();
  const mine = access.specialist;
  const unreadBadge = Number.isSafeInteger(unread) ? badge(unread) : '';
  function row(id: MenuDestination, label: string, visible = true, last = false) {
    const count = id === 'myWaitlist' && Number.isSafeInteger(waiting) && waiting > 0 ? waiting : 0;
    return visible ? (
      <Pressable
        key={id}
        accessibilityRole="button"
        accessibilityLabel={
          count ? fill(t.mySpace.waitingCount, { label, count: String(count) }) : label
        }
        onPress={() => open(id)}
        style={[styles.row, mine && styles.mineRow, last && styles.lastRow]}
      >
        <Text style={[styles.label, mine && styles.mineLabel]}>{label}</Text>
        {count ? (
          <Text aria-hidden style={styles.waiting}>
            {badge(count)}
          </Text>
        ) : null}
        <Text style={{ color: colors.text }} aria-hidden>
          ›
        </Text>
      </Pressable>
    ) : null;
  }
  const group = (rows: ReactNode) =>
    mine ? <View style={styles.mineCard}>{rows}</View> : <Card>{rows}</Card>;
  const titles = businessMenuTitles(t, mine);
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text accessibilityRole="header" style={styles.section}>
        {t.navigation.more}
      </Text>
      <View style={styles.header}>
        {!mine && (
          <View style={styles.avatar} aria-hidden>
            <Text style={styles.initials}>{clientInitials(salonName)}</Text>
          </View>
        )}
        <View style={styles.identity}>
          <Text accessibilityRole="header" style={styles.name}>
            {(mine && personName) || salonName}
          </Text>
          <Text style={styles.role}>
            {t.salons.role[salon.role]}
            {mine ? ` · ${salonName}` : ''}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            unreadBadge ? `${t.notifications.open} (${unreadBadge})` : t.notifications.open
          }
          onPress={() => open('bell')}
          style={styles.bell}
        >
          {!!unreadBadge && (
            <Text aria-hidden style={styles.count}>
              {unreadBadge}
            </Text>
          )}
          <View aria-hidden style={styles.bellDome} />
          <View aria-hidden style={styles.bellRim} />
          <View aria-hidden style={styles.bellClapper} />
        </Pressable>
      </View>
      {active && access.settings && (
        <MenuBookingLink
          key={JSON.stringify([salon.orgId, salon.locationId])}
          onOpen={() => open('link')}
          api={api}
          t={t}
          salon={salon}
        />
      )}
      {businessMenuSections(t, access, hasProfile, lookWords[locale]).map(
        (rows, index) =>
          rows.length > 0 && (
            <View key={index} style={{ gap: 8 }}>
              <Text accessibilityRole="header" style={styles.section}>
                {titles[index]}
              </Text>
              {group(rows.map((item, i) => row(item.id, item.label, true, i === rows.length - 1)))}
            </View>
          ),
      )}
      {mine ? (
        group(
          <>
            {row('profile', t.profile.open, hasProfile)}
            {row('look', lookWords[locale].look, true, !canChangeSalon)}
            {row('changeSalon', t.changeSalon, canChangeSalon, true)}
          </>,
        )
      ) : (
        <>
          {row('profile', t.profile.open, hasProfile)}
          {row('changeSalon', t.changeSalon, canChangeSalon)}
        </>
      )}
      <LanguagePicker error={localeError} t={t} locale={locale} onLocale={onLocale} />
      <Button kind="link" label={t.signOut} onPress={onSignOut} />
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 16, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: { color: colors.onAccent, fontWeight: '700' },
  identity: { flex: 1, minWidth: 0 },
  name: { fontSize: 20, fontWeight: '700', color: colors.ink },
  role: { color: colors.muted },
  bell: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderRadius: 22,
  },
  bellDome: {
    width: 16,
    height: 15,
    borderWidth: 2,
    borderColor: colors.ink,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    borderBottomWidth: 0,
  },
  bellRim: { width: 20, height: 2, backgroundColor: colors.ink, borderRadius: 1 },
  bellClapper: {
    width: 6,
    height: 3,
    marginTop: 1,
    backgroundColor: colors.ink,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  count: {
    // Keep the usual 14-point badge above the dome and reserve any extra height.
    alignSelf: 'flex-end',
    marginTop: -14,
    right: -3,
    color: colors.onAccent,
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: 5,
    fontSize: 12,
  },
  section: { fontSize: 22, fontWeight: '700', color: colors.ink, marginTop: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 44,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  lastRow: { borderBottomWidth: 0 },
  label: { fontWeight: '600', color: colors.ink, flexShrink: 1 },
  mineCard: {
    paddingHorizontal: 16,
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
  },
  mineRow: { minHeight: 54, paddingVertical: 10 },
  mineLabel: { flexGrow: 1, flexBasis: 0, fontSize: 16 },
  waiting: {
    minWidth: 26,
    borderRadius: 13,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '700',
    color: colors.onAccent,
    backgroundColor: colors.accent,
  },
}));
