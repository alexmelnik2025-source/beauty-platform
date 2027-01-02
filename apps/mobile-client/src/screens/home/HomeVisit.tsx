import { useEffect, useEffectEvent, useState, type ComponentProps } from 'react';
import { AppState, Platform, Text, View } from 'react-native';
import { todayIn, type ClientApi, type Locale } from '../../api';
import { formatDay } from '../../format';
import type { Dictionary } from '../../i18n';
import { formatPhone } from '../../phone';
import { directionsUrl } from '../../salon';
import { Button, colors, Pressable } from '../../ui';
import { clockText } from '../../us';
import { useVisitMemory } from '../../useVisitMemory';
import { nearestVisit, visitMemory, type SavedVisit } from '../../visitMemory';
import { startsUpper, timeLeft } from '../../timeLeft';
import { timeLeftWords } from '../../locales/timeLeftWords';
import { visitCopy } from '../../locales/visitCopy';
import { SoftButton } from '../booking/SoftButton';
import { useSingleTap } from '../profile/useSingleTap';
import { HomeRebook } from './HomeRebook';
import { nearestVisitWords } from './nearestVisitWords';
import { OfflineBanner } from '../OfflineBanner';
import { useLargeText } from '../useLargeText';
import { visitCardWords, visitStaffName } from '../visitCardWords';
import { useVisitLink } from '../VisitQuickActions';
import { themedStyles } from '../../theme';

type Props = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  /** The start screen is the one on show: nothing is read behind another tab. */
  visible: boolean;
  onOpen: (id: string) => void;
  onBook: ComponentProps<typeof HomeRebook>['onBook'];
  onSessionEnded: () => void;
};

/**
 * Above the categories: the nearest upcoming visit or, without one, booking the last one again.
 * Takes no place until there is something to show.
 */
export function HomeVisit(props: Props) {
  const { api, locale, visible } = props;
  const { visits, offline, readAt, version, confirmed } = useVisitMemory(api);
  const sessionEnded = useEffectEvent(props.onSessionEnded);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const memory = visitMemory(api);
    if (!visible || !memory?.isStale()) return;
    memory.read().catch(() => {
      // The start screen works without the card; only an ended session matters here.
      if (!api.signedIn) sessionEnded();
    });
  }, [api, visible, version]);

  // "in 1 h 20 min" follows the clock, and a finished visit leaves.
  const waiting = visible && !!visits?.length;
  useEffect(() => {
    if (!waiting) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 30_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [waiting]);

  const visit = nearestVisit(visits, now);
  if (!visit)
    return confirmed && visits && !offline ? (
      <HomeRebook
        api={api}
        t={props.t}
        locale={locale}
        visible={visible}
        version={version}
        onBook={props.onBook}
        onSessionEnded={props.onSessionEnded}
      />
    ) : null;
  return (
    <>
      {offline ? <OfflineBanner readAt={readAt} locale={locale} /> : null}
      <VisitCard key={visit.id} {...props} visit={visit} now={now} />
    </>
  );
}

function VisitCard({
  t,
  locale,
  visit,
  now,
  onOpen,
}: Props & {
  visit: SavedVisit;
  now: number;
}) {
  const large = useLargeText();
  const open = useSingleTap(() => onOpen(visit.id));
  const today = visit.date <= todayIn(visit.timezone, new Date(now));
  // A visit that is going on is still "today".
  const when = timeLeft(visit, locale, t.units, now) ?? timeLeftWords[locale].today;
  const chip = today ? startsUpper(when, locale) : `${nearestVisitWords[locale]} · ${when}`;
  const time = clockText(visit.time, locale, visit.timezone);
  const title = `${time} · ${formatDay(visit.date, locale, visit.timezone)}`;
  const what = `${visit.service.name} · ${visitStaffName(visit.staff.displayName, locale)}`;
  const label = [chip, title, what, visit.awaitingApproval && t.visits.waiting]
    .filter(Boolean)
    .join('. ');
  return (
    <View testID="home-visit" style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={Platform.OS === 'web' ? undefined : t.visit.open}
        onPress={open}
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
      >
        <View style={styles.text}>
          <Text style={styles.chip}>{chip}</Text>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.what}>{what}</Text>
          {visit.awaitingApproval ? <Text style={styles.what}>⏳ {t.visits.waiting}</Text> : null}
        </View>
        <Text aria-hidden style={styles.arrow}>
          ›
        </Text>
      </Pressable>
      {today ? <DayActions visit={visit} locale={locale} large={large} /> : null}
    </View>
  );
}

/** On the day of the visit: the way there and the phone. */
function DayActions({
  visit,
  locale,
  large,
}: {
  visit: SavedVisit;
  locale: Locale;
  large: boolean;
}) {
  const { salon } = visit;
  const words = visitCardWords[locale];
  const copy = visitCopy[locale];
  const phone = salon.phone?.trim() ?? '';
  const route = useVisitLink({
    success: copy.directionsOpened,
    openError: copy.openLinkError,
    getUrl: () => directionsUrl(salon, Platform.OS),
  });
  const call = useVisitLink({ phone, openError: copy.openLinkError });
  const hasAddress = Boolean(salon.addressLine.trim() || salon.city.trim());
  if (!hasAddress && !phone) return null;
  return (
    <View style={{ gap: 6 }}>
      <View style={[styles.actions, large && { flexDirection: 'column', flexWrap: 'nowrap' }]}>
        {hasAddress ? (
          <View style={!large && styles.half}>
            <Button
              label={words.route}
              busy={route.busy}
              onPress={() => {
                call.clear();
                void route.open();
              }}
            />
          </View>
        ) : null}
        {phone ? (
          <View style={!large && styles.half}>
            <SoftButton
              outline
              label={words.call}
              a11yLabel={`${words.call} ${formatPhone(phone)}`}
              busy={call.busy}
              onPress={() => {
                route.clear();
                void call.open();
              }}
            />
          </View>
        ) : null}
      </View>
      {route.message}
      {call.message}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    gap: 12,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1, alignItems: 'flex-start', gap: 4 },
  chip: {
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  title: {
    maxWidth: '100%',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: colors.ink,
  },
  what: { maxWidth: '100%', fontSize: 14, color: colors.muted },
  arrow: { fontSize: 20, color: colors.muted },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  half: { flexGrow: 1, flexBasis: 115, maxWidth: '100%' },
}));
