import { Text, View } from 'react-native';
import { ReviewCard } from '../ReviewCard';
import type { ClientApi, ClientAppointment, Locale } from '../api';
import { formatDay, formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { Card, colors } from '../ui';
import { visitLabel } from './TimeLeftLabel';
import { useLargeText } from './useLargeText';
import { walletWords } from './walletWords';
import { themedStyles } from '../theme';

/** After the visit: how it was, and the bonuses it brought. */
export function CompletedVisitCard(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visit: ClientAppointment;
  onSessionEnded: () => void;
}) {
  const { api, t, locale, visit } = props;
  const large = useLargeText();
  // The salon takes reviews and this visit has none yet: the stars are what the card asks for.
  const ask = visit.canRate === true;
  const earned = visit.payment?.earnedBonusGrosze ?? 0;
  return (
    <Card>
      <Text style={visitLabel.label}>{t.visits.status.completed}</Text>
      <Text role="heading" aria-level={1} style={styles.title}>
        {ask ? fill(t.review.ask, { staff: visit.staff.displayName }) : visit.service.name}
      </Text>
      <Text style={[styles.muted, large && { lineHeight: undefined }]}>
        {[
          ask ? visit.service.name : visit.staff.displayName,
          formatDay(visit.date, locale, visit.timezone),
        ].join(' · ')}
      </Text>
      <ReviewCard
        bare
        key={visit.id}
        api={api}
        t={t}
        locale={locale}
        visitId={visit.id}
        staffName={visit.staff.displayName}
        timeZone={visit.timezone}
        onSessionEnded={props.onSessionEnded}
      />
      {earned > 0 ? (
        <View accessible style={styles.earned} testID="visit-earned">
          <Text style={styles.label}>{walletWords[locale].visitEarned}</Text>
          <Text style={styles.amount}>+{formatPrice(earned, visit.currency, locale)}</Text>
        </View>
      ) : null}
    </Card>
  );
}

const styles = themedStyles(() => ({
  title: { fontSize: 19, fontWeight: '700', letterSpacing: -0.3, color: colors.ink },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
  earned: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: colors.line,
  },
  label: { maxWidth: '100%', fontSize: 15, color: colors.ink },
  amount: { maxWidth: '100%', fontSize: 15, fontWeight: '700', color: colors.success },
}));
