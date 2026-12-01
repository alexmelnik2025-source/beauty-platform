import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Locale } from '../api';
import type { businessMenuAccess } from '../businessMenu';
import type { Dictionary } from '../i18n';
import { badge } from '../notifications';
import { Button, Card, colors, Heading, Pressable } from '../ui';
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
  access,
  hasProfile,
  canChangeSalon,
  unread,
  open,
  onSignOut,
}: {
  t: Dictionary;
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
  function section(title: string) {
    return (
      <Text accessibilityRole="header" style={styles.section}>
        {title}
      </Text>
    );
  }
  function shelf(title: string) {
    return (
      <Text
        accessibilityRole="header"
        style={[styles.shelf, locale !== 'uk' && locale !== 'ru' && styles.condensed]}
      >
        {title.toLocaleUpperCase(locale)}
      </Text>
    );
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
      {shelf(m.salon)}
      <Card>
        {row('calendar', t.navigation.calendar)}
        {row('clients', t.clients.open, access.clients)}
        {access.team && section(m.teamAndHours)}
        {row('team', t.team.open, access.team)}
        {row('teamHours', t.schedule.teamOpen, access.team)}
        {row('schedule', t.schedule.open, hasProfile && access.schedule)}
        {row('services', t.services.open, access.services)}
        {access.settings && section(m.onlineBooking)}
        {row('link', t.bookingLink.open, access.settings)}
        {row('guard', t.guard.open, access.settings)}
        {section(m.marketing)}
        {row('happy', t.happyHours.open, access.settings)}
        {row('vouchers', t.vouchers.open)}
        {row('loyalty', t.loyalty.open, access.settings)}
        {row('waitlist', t.waitlist.title, access.waitlist)}
        {row('reviews', t.reviews.open)}
        {row('reports', t.reports.open, access.reports)}
        {row('history', t.history.open, access.history)}
        {access.settings && section(t.navigation.salonDetails)}
        {row('settings', t.navigation.settings, access.settings)}
        {row('messages', t.messages.open, access.messages)}
      </Card>
      {access.orders && (
        <>
          {shelf(m.shop)}
          <Card>
            {row('products', t.navigation.products, access.shop)}
            {row('stock', t.navigation.inventory, access.shop)}
            {row('orders', m.orders.title)}
            {row('shopSettings', m.shopSettings, access.shop)}
          </Card>
        </>
      )}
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
  shelf: { fontSize: 24, fontWeight: '900', color: colors.ink },
  condensed: {
    fontFamily: Platform.select({
      android: 'sans-serif-condensed',
      ios: 'AvenirNextCondensed-Heavy',
      web: '"Arial Narrow", "Roboto Condensed", sans-serif',
    }),
  },
  section: { fontWeight: '700', color: colors.muted, marginTop: 8 },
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
