import { useEffect, useEffectEvent } from 'react';
import { BackHandler, ScrollView, Text, View } from 'react-native';
import type { ClientApi, Locale } from '../api';
import { formatDay, formatPrice, parseInstant, salonAddress } from '../format';
import type { Dictionary } from '../i18n';
import { Button, Card, colors } from '../ui';
import { clockText } from '../us';
import { visitDue } from '../visitDue';
import { listedVisit, type SavedVisit } from '../visitMemory';
import { SoftButton } from './booking/SoftButton';
import { OfflineBanner } from './OfflineBanner';
import { offlineWords } from './offlineWords';
import { orderWords } from './orderWords';
import { useLargeText } from './useLargeText';
import { visitCardWords, visitStaffName } from './visitCardWords';
import { PaymentRow } from './VisitPayment';
import { VisitQuickActions } from './VisitQuickActions';
import { themedStyles } from '../theme';

/**
 * A visit from the phone's copy: when, where and how to get there. What needs the server — moving,
 * cancelling, the calendar, wishes and products — waits for the internet.
 */
export function OfflineVisit(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visit: SavedVisit;
  readAt: number;
  onBack: () => void;
  onSessionEnded: () => void;
}) {
  const { api, t, locale, visit } = props;
  const words = offlineWords[locale];
  const large = useLargeText();
  const back = useEffectEvent(props.onBack);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, []);
  const day = formatDay(visit.date, locale, visit.timezone);
  const address = salonAddress(visit.salon);
  const minutes = visit.service.durationMinutes;
  const details = [
    visit.service.name,
    visitStaffName(visit.staff.displayName, locale),
    minutes > 0 ? `${minutes} ${t.visits.minutes}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const muted = [styles.muted, large && { lineHeight: undefined }];
  const changeable = visit.canChange && !(parseInstant(visit.changeableUntil) <= Date.now());
  const money = (grosze: number) => formatPrice(grosze, visit.currency, locale);
  const bonus = (visit.reservedBonusGrosze ?? 0) + (visit.paidBonusGrosze ?? 0);
  const products = visit.productsGrosze;
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.top}>
        <Button kind="link" label={t.visit.back} onPress={props.onBack} />
      </View>
      <OfflineBanner readAt={props.readAt} locale={locale} />
      <Card>
        <Text role="heading" aria-level={1} style={styles.when}>
          {clockText(visit.time, locale, visit.timezone)} · {day}
        </Text>
        {visit.awaitingApproval ? <Text style={muted}>⏳ {t.visits.waiting}</Text> : null}
        <Text style={[styles.what, large && { lineHeight: undefined }]}>{details}</Text>
        <Text style={styles.salon}>{visit.salon.name}</Text>
        {address ? <Text style={muted}>{address}</Text> : null}
        <View style={styles.actions}>
          {changeable ? (
            <View style={[styles.pair, large && { flexDirection: 'column', flexWrap: 'nowrap' }]}>
              <View style={!large && styles.half}>
                <SoftButton disabled label={t.visit.move} onPress={() => undefined} />
              </View>
              <View style={!large && styles.half}>
                <SoftButton
                  disabled
                  label={orderWords[locale].cancel}
                  a11yLabel={t.visit.cancel}
                  onPress={() => undefined}
                />
              </View>
            </View>
          ) : null}
          <VisitQuickActions
            api={api}
            t={t}
            locale={locale}
            visit={listedVisit(visit)}
            calendar={false}
            disabled={false}
            onSessionEnded={props.onSessionEnded}
          />
          <Text style={muted}>
            {changeable
              ? [words.change, visit.salon.phone && words.orCall].filter(Boolean).join(' ')
              : t.visit.tooLateHint}
          </Text>
        </View>
      </Card>
      <View
        role="region"
        aria-label={visitCardWords[locale].payment}
        style={styles.payment}
        testID="offline-payment"
      >
        <Text role="heading" aria-level={2} style={styles.title}>
          {visitCardWords[locale].payment}
        </Text>
        <PaymentRow label={t.visit.price} amount={money(visit.service.priceGrosze)} />
        {visit.discountGrosze > 0 ? (
          <PaymentRow label={t.visit.discount} amount={`−${money(visit.discountGrosze)}`} />
        ) : null}
        {bonus > 0 ? <PaymentRow label={t.bonuses.mine} amount={`−${money(bonus)}`} /> : null}
        {products ? <PaymentRow label={t.visitProducts.title} amount={money(products)} /> : null}
        {/* Without knowing the products put aside, a total could be too low. */}
        {products === undefined ? null : (
          <View accessible style={[styles.total, large && styles.stacked]}>
            <Text style={styles.totalLabel}>{visitCardWords[locale].toPay}</Text>
            <Text style={[styles.totalAmount, !large && { marginLeft: 'auto' }]}>
              {money(visitDue(visit, products))}
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 14 },
  top: { flexDirection: 'row', marginHorizontal: -8 },
  when: { fontSize: 19, fontWeight: '700', letterSpacing: -0.3, color: colors.ink },
  what: { fontSize: 15, lineHeight: 21, color: colors.ink },
  salon: { marginTop: 6, fontSize: 15, fontWeight: '600', color: colors.ink },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
  actions: { gap: 8, marginTop: 10 },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  half: { flexGrow: 1, flexBasis: 115, maxWidth: '100%' },
  payment: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink, paddingBottom: 8 },
  total: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: 12,
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingTop: 10,
  },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  totalLabel: { flexShrink: 1, fontSize: 15, fontWeight: '700', color: colors.ink },
  totalAmount: { maxWidth: '100%', fontSize: 24, fontWeight: '800', color: colors.ink },
}));
