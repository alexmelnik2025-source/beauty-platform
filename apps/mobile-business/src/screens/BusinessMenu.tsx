import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import type { businessMenuAccess } from '../businessMenu';
import type { Dictionary } from '../i18n';
import { badge } from '../notifications';
import { Button, Card, colors, Heading, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { MenuBookingLink } from './BookingLinkScreen';
import { LanguagePicker } from './LanguagePicker';

export type MenuDestination =
  | 'calendar'
  | 'clients'
  | 'team'
  | 'teamHours'
  | 'schedule'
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
  | 'products'
  | 'stock'
  | 'orders'
  | 'shopSettings'
  | 'profile'
  | 'changeSalon'
  | 'bell';

export function BusinessMenu({
  t,
  locale,
  onLocale,
  api,
  salon,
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
  locale: Locale;
  onLocale: (locale: Locale) => void;
  access: ReturnType<typeof businessMenuAccess>;
  hasProfile: boolean;
  canChangeSalon: boolean;
  unread: number;
  open: (destination: MenuDestination) => void;
  onSignOut: () => void;
}) {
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
      <View style={styles.header}>
        <Heading>{t.navigation.more}</Heading>
        <Button
          kind="link"
          compact
          label={unread ? `🔔 ${badge(unread)}` : '🔔'}
          a11yLabel={unread ? `${t.notifications.open} (${badge(unread)})` : t.notifications.open}
          onPress={() => open('bell')}
        />
        <LanguagePicker t={t} locale={locale} onLocale={onLocale} />
      </View>
      {access.settings && (
        <MenuBookingLink
          key={JSON.stringify([salon.orgId, salon.locationId])}
          api={api}
          t={t}
          salon={salon}
        />
      )}
      <Text accessibilityRole="header" style={styles.section}>
        {t.appTitle}
      </Text>
      <Card>
        {row('calendar', t.navigation.calendar)}
        {row('team', t.team.open, access.team)}
        {row('teamHours', t.schedule.teamOpen, access.team)}
        {row('schedule', t.schedule.open, hasProfile && access.schedule)}
        {row('services', t.services.open, access.services)}
        {row('link', t.bookingLink.open, access.settings)}
        {row('guard', t.guard.open, access.settings)}
        {row('history', t.history.open, access.history)}
        {row('settings', t.navigation.settings, access.settings)}
      </Card>
      <Text accessibilityRole="header" style={styles.section}>
        {m.clientsAndSales}
      </Text>
      <Card>
        {row('clients', t.clients.open, access.clients)}
        {row('messages', t.messages.open, access.messages)}
        {row('waitlist', t.waitlist.title, access.waitlist)}
        {row('reviews', t.reviews.open)}
        {row('happy', t.happyHours.open, access.settings)}
        {row('vouchers', t.vouchers.open)}
        {row('loyalty', t.loyalty.open, access.settings)}
        {row('reports', t.reports.open, access.reports)}
        {row('products', t.navigation.products, access.shop)}
        {row('orders', m.orders.title, access.orders)}
        {row('shopSettings', m.shopSettings, access.shop)}
      </Card>
      {row('profile', t.profile.open, hasProfile)}
      {row('changeSalon', t.changeSalon, canChangeSalon)}
      <Button kind="link" label={t.signOut} onPress={onSignOut} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12 },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  section: { fontSize: 22, fontWeight: '700', color: colors.ink, marginTop: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  label: { fontWeight: '600', color: colors.ink, flexShrink: 1 },
});
