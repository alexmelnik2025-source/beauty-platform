import { useTabPage } from '../tabPage';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import { businessMenuSections, type businessMenuAccess } from '../businessMenu';
import type { Dictionary } from '../i18n';
import { clientInitials } from '../clients';
import { badge } from '../notifications';
import { Button, Card, colors, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { MenuBookingLink } from './BookingLinkScreen';
import { LanguagePicker } from './LanguagePicker';

export type MenuDestination =
  | 'team'
  | 'schedule'
  | 'analysis'
  | 'services'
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
  | 'orders'
  | 'profile'
  | 'changeSalon'
  | 'bell';

export function BusinessMenu({
  t,
  locale,
  onLocale,
  api,
  salon,
  salonName,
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
  locale: Locale;
  onLocale: (locale: Locale) => void;
  access: ReturnType<typeof businessMenuAccess>;
  hasProfile: boolean;
  canChangeSalon: boolean;
  unread: number;
  open: (destination: MenuDestination) => void;
  onSignOut: () => void;
}) {
  const active = useTabPage();
  const m = t.businessMenu;
  function row(id: MenuDestination, label: string, visible = true) {
    return visible ? (
      <Pressable
        key={id}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => open(id)}
        style={styles.row}
      >
        <Text style={styles.label}>{label}</Text>
        <Text aria-hidden>›</Text>
      </Pressable>
    ) : null;
  }
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text accessibilityRole="header" style={styles.section}>
        {t.navigation.more}
      </Text>
      <View style={styles.header}>
        <View style={styles.avatar} aria-hidden>
          <Text style={styles.initials}>{clientInitials(salonName)}</Text>
        </View>
        <View style={styles.identity}>
          <Text accessibilityRole="header" style={styles.name}>
            {salonName}
          </Text>
          <Text style={styles.role}>{t.salons.role[salon.role]}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            unread ? `${t.notifications.open} (${badge(unread)})` : t.notifications.open
          }
          onPress={() => open('bell')}
          style={styles.bell}
        >
          <View aria-hidden style={styles.bellDome} />
          <View aria-hidden style={styles.bellRim} />
          <View aria-hidden style={styles.bellClapper} />
          {unread > 0 && <Text style={styles.count}>{badge(unread)}</Text>}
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
      {businessMenuSections(t, access, hasProfile).map(
        (rows, index) =>
          rows.length > 0 && (
            <View key={index} style={{ gap: 8 }}>
              <Text accessibilityRole="header" style={styles.section}>
                {index === 0 ? t.appTitle : m.clientsAndSales}
              </Text>
              <Card>{rows.map((item) => row(item.id, item.label))}</Card>
            </View>
          ),
      )}
      {row('profile', t.profile.open, hasProfile)}
      {row('changeSalon', t.changeSalon, canChangeSalon)}
      <LanguagePicker t={t} locale={locale} onLocale={onLocale} />
      <Button kind="link" label={t.signOut} onPress={onSignOut} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: { color: colors.card, fontWeight: '700' },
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
    position: 'absolute',
    top: -3,
    right: -3,
    color: colors.card,
    backgroundColor: colors.ink,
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
  label: { fontWeight: '600', color: colors.ink, flexShrink: 1 },
});
