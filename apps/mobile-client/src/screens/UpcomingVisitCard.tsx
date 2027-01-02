import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { ClientAppointment, Locale } from '../api';
import { formatDay, formatInstant, visitActions, salonAddress } from '../format';
import { fill, type Dictionary } from '../i18n';
import { Card, colors, ErrorText, Pressable } from '../ui';
import { SoftButton } from './booking/SoftButton';
import { orderWords } from './orderWords';
import { TimeLeftLabel } from './TimeLeftLabel';
import { useLargeText } from './useLargeText';
import type { useVisitChanges } from './visitChanges';
import { visitCardWords } from './visitCardWords';
import { clockText } from '../us';
import { themedStyles } from '../theme';

function displayName(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

/** When, what and where, the two changes and the ways to reach the salon — on the first screen. */
export function UpcomingVisitCard(props: {
  visit: ClientAppointment;
  t: Dictionary;
  locale: Locale;
  changes: ReturnType<typeof useVisitChanges<ClientAppointment>>;
  quickActions: ReactNode;
}) {
  const { visit, t, locale, changes } = props;
  const v = t.visit;
  const large = useLargeText();
  const actions = visitActions(visit);
  const address = salonAddress(visit.salon);
  const salonName = displayName(visit.salon?.name);
  const time = displayName(visit.time);
  const day = formatDay(visit.date, locale, visit.timezone);
  const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
  const clock = clockText(time, locale, visit.timezone);
  const duration = visit.service?.durationMinutes;
  const details = [
    displayName(visit.service?.name),
    displayName(visit.staff?.displayName),
    Number.isFinite(duration) && duration > 0 ? `${duration} ${t.visits.minutes}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const muted = [styles.muted, large && { lineHeight: undefined }];
  return (
    <Card>
      <TimeLeftLabel visit={visit} locale={locale} t={t} />
      <Text role="heading" aria-level={1} style={styles.when}>
        {validTime ? (day === '—' ? clock : `${clock} · ${day}`) : day}
      </Text>
      {/* A confirmed visit needs no word about it; one the salon still has to accept does. */}
      {visit.awaitingApproval ? <Text style={styles.badge}>⏳ {t.visits.waiting}</Text> : null}
      {details ? <Text style={styles.what}>{details}</Text> : null}
      {salonName ? <Text style={styles.salon}>{salonName}</Text> : null}
      {address ? <Text style={muted}>{address}</Text> : null}
      <View style={styles.actions}>
        {actions.move && !changes.moving && !changes.asking ? (
          <View style={[styles.pair, large && { flexDirection: 'column', flexWrap: 'nowrap' }]}>
            <View style={!large && styles.half}>
              <SoftButton label={v.move} disabled={changes.busy} onPress={changes.startMoving} />
            </View>
            <View style={!large && styles.half}>
              <SoftButton
                danger
                label={orderWords[locale].cancel}
                a11yLabel={v.cancel}
                disabled={changes.busy}
                onPress={changes.askCancel}
              />
            </View>
          </View>
        ) : null}
        {props.quickActions}
        {actions.cancel ? (
          <Text style={muted}>
            {fill(visitCardWords[locale].changeUntil, {
              when: formatInstant(visit.changeableUntil, locale, {
                // An undefined zone would silently use the device's time.
                timeZone: visit.timezone ?? '',
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              }),
            })}
          </Text>
        ) : changes.lateAction ? (
          <ErrorText>{v.tooLate}</ErrorText>
        ) : actions.tooLate ? (
          <Text style={muted}>{v.tooLateHint}</Text>
        ) : null}
      </View>
    </Card>
  );
}

/** Share as a small icon in the header; the arrow and the tray are drawn, not a font glyph. */
export function ShareIconButton(props: { label: string; busy: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.busy, busy: props.busy }}
      aria-busy={props.busy}
      disabled={props.busy}
      onPress={props.onPress}
      style={({ pressed }) => [styles.share, (props.busy || pressed) && { opacity: 0.6 }]}
    >
      <View style={styles.icon} aria-hidden>
        <View style={styles.tray} />
        <View style={styles.shaft} />
        <View style={styles.tip} />
      </View>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  when: { fontSize: 19, fontWeight: '700', letterSpacing: -0.3, color: colors.ink },
  what: { fontSize: 15, lineHeight: 21, color: colors.ink },
  salon: { marginTop: 6, fontSize: 15, fontWeight: '600', color: colors.ink },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
  badge: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    marginVertical: 2,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  actions: { gap: 8, marginTop: 10 },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  half: { flexGrow: 1, flexBasis: 115, maxWidth: '100%' },
  share: { alignItems: 'center', justifyContent: 'center' },
  icon: { width: 18, height: 20 },
  tray: {
    position: 'absolute',
    left: 1,
    right: 1,
    bottom: 1,
    height: 10,
    borderWidth: 2,
    borderTopWidth: 0,
    borderColor: colors.ink,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
  },
  shaft: {
    position: 'absolute',
    left: 8,
    top: 2,
    width: 2,
    height: 12,
    backgroundColor: colors.ink,
  },
  tip: {
    position: 'absolute',
    left: 5.5,
    top: 2,
    width: 7,
    height: 7,
    borderTopWidth: 2,
    borderLeftWidth: 2,
    borderColor: colors.ink,
    transform: [{ rotate: '45deg' }],
  },
}));
