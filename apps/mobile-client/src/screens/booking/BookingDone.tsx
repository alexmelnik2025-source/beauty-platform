import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { BackHandler, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import type { BookingConfirmed, ClientApi, Locale, PublicLocation } from '../../api';
import { bookedVisitApi } from '../../bookedVisit';
import { API_URL } from '../../config';
import { formFailure } from '../../errors';
import { FormFeedback } from '../../FormFeedback';
import { formatDay, visitActions } from '../../format';
import type { Dictionary } from '../../i18n';
import { directionsUrl } from '../../salon';
import { shareSalon, visitShareMessage } from '../../share';
import { Button, Card, colors, ErrorText, Heading } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { orderWords } from '../orderWords';
import { shareTools } from '../shareTools';
import { useLargeText } from '../useLargeText';
import { CancelVisit, MoveVisit, useVisitChanges } from '../visitChanges';
import { BookedProducts } from './BookedProducts';
import { bookingDoneWords } from './bookingDoneWords';
import { SoftButton } from './SoftButton';

/** The last screen of the booking: the visit can still be changed or cancelled right here. */
export function BookingDone(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  salon: PublicLocation;
  booked: BookingConfirmed;
  products: Pick<ComponentProps<typeof BookedProducts>, 'chosen' | 'result' | 'nameOf'>;
  /** The visit is not the one the list of visits may already show. */
  onChanged: () => void;
  onSessionEnded: () => void;
  onClose: () => void;
  onVisits: () => void;
}) {
  const { api, t, locale, salon, booked, onChanged, onSessionEnded } = props;
  const b = t.book;
  const words = bookingDoneWords[locale];
  const large = useLargeText();
  const [visit, setVisit] = useState(booked.appointment);
  const access = useMemo(
    () => bookedVisitApi(api, booked.manageToken, onSessionEnded),
    [api, booked.manageToken, onSessionEnded],
  );
  const [calendarInfo, setCalendarInfo] = useState<'opened' | 'error'>();
  const [mapFailed, setMapFailed] = useState(false);
  // Task 418: what "Udostępnij wizytę" says after it ran (copied, failed).
  const [shareInfo, setShareInfo] = useState('');

  function changed(updated: typeof visit) {
    setVisit(updated);
    // Both messages were about the previous time.
    setCalendarInfo(undefined);
    setShareInfo('');
    onChanged();
  }
  async function refresh() {
    try {
      changed(await withNetworkTimeout(access.appointment(visit.id)));
    } catch (e) {
      changes.setError(formFailure(e, t, () => void refresh()));
    }
  }
  const changes = useVisitChanges({
    client: api,
    api: access,
    visit,
    t,
    onVisit: changed,
    onUncertain: onChanged,
    refresh,
  });
  const { changing, busy, moving, asking, stopMoving, keepVisit } = changes;

  // Android "back" closes the open question first, and never leaves in the middle of a change.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (changing.current) return true;
      if (moving) stopMoving();
      else if (asking) keepVisit();
      else return false;
      return true;
    });
    return () => sub.remove();
  });

  const cancelled = visit.status === 'cancelled';
  const actions = visitActions(visit);
  const waiting = visit.awaitingApproval;
  const day = formatDay(visit.date, locale);
  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.brand}>{salon.name.toUpperCase()}</Text>
        <Button
          kind="link"
          label="×"
          a11yLabel={t.salon.closePhoto}
          disabled={busy}
          onPress={props.onClose}
        />
      </View>
      <View style={styles.title}>
        <View style={[styles.badge, cancelled && { backgroundColor: colors.muted }]} aria-hidden>
          <Text style={styles.mark}>{cancelled ? '×' : '✓'}</Text>
        </View>
        <View style={styles.titleText}>
          {/* Task 161b: the salon's cancellation guard asks it to accept this visit first. */}
          <Heading>
            {cancelled ? t.visit.cancelled : waiting ? b.doneTitleWaiting : b.doneTitle}
          </Heading>
          {cancelled ? null : (
            <Text style={[styles.muted, large && { lineHeight: undefined }]}>
              {waiting ? b.doneLeadWaiting : b.doneLead}
            </Text>
          )}
        </View>
      </View>
      {!cancelled && changes.done ? (
        <Text role="status" aria-live="polite" style={styles.moved}>
          {changes.done}
        </Text>
      ) : null}
      <Card>
        <Text style={[styles.big, cancelled && styles.faded]}>
          {visit.time} · {day}
        </Text>
        <Text style={styles.text}>
          {visit.service.name} · {visit.staff.displayName}
        </Text>
        <Text style={styles.muted}>
          {salon.addressLine}, {salon.city}
        </Text>
        <FormFeedback failure={changes.error} retryLabel={t.retry} busy={busy} />
        {actions.move && !moving && !asking ? (
          <View style={[styles.actions, large && { flexDirection: 'column' }]}>
            <View style={!large && styles.action}>
              <SoftButton label={t.visit.move} disabled={busy} onPress={changes.startMoving} />
            </View>
            <View style={!large && styles.action}>
              <SoftButton
                danger
                label={orderWords[locale].cancel}
                a11yLabel={t.visit.cancel}
                disabled={busy}
                onPress={changes.askCancel}
              />
            </View>
          </View>
        ) : null}
        {actions.tooLate ? (
          <View style={styles.late}>
            {changes.lateAction ? (
              <ErrorText>{t.visit.tooLate}</ErrorText>
            ) : (
              <Text style={styles.muted}>{t.visit.tooLateHint}</Text>
            )}
            {salon.phone ? (
              <SoftButton
                label={`${t.visit.callSalon} ${salon.phone}`}
                onPress={() => void Linking.openURL(`tel:${salon.phone}`)}
              />
            ) : null}
          </View>
        ) : null}
      </Card>
      {actions.move && moving ? (
        <MoveVisit changes={changes} visit={visit} t={t} locale={locale} />
      ) : null}
      {actions.cancel && asking ? (
        <CancelVisit changes={changes} visit={visit} t={t} locale={locale} />
      ) : null}
      {cancelled ? null : (
        <BookedProducts
          {...props.products}
          client={api}
          api={access}
          t={t}
          locale={locale}
          visitId={visit.id}
          disabled={busy}
        />
      )}
      {cancelled || waiting || moving ? null : (
        <View style={{ gap: 4 }}>
          <Button
            label={t.visit.addToCalendar}
            disabled={busy}
            onPress={() =>
              // The file is made when it is opened, so it always has the visit's current time.
              void Linking.openURL(
                `${API_URL}/v1/public/appointments/${encodeURIComponent(booked.manageToken)}/calendar.ics`,
              ).then(
                () => setCalendarInfo('opened'),
                () => setCalendarInfo('error'),
              )
            }
          />
          {calendarInfo === 'opened' && (
            <Text role="status" style={styles.muted}>
              {t.visit.calendarAdded}
            </Text>
          )}
          {calendarInfo === 'error' && <ErrorText>{t.error.generic}</ErrorText>}
        </View>
      )}
      {cancelled ? null : (
        <View style={{ gap: 4 }}>
          <Button
            kind="secondary"
            label={t.visit.directions}
            onPress={() => {
              setMapFailed(false);
              void Linking.openURL(directionsUrl(salon, Platform.OS)).catch(() =>
                setMapFailed(true),
              );
            }}
          />
          {mapFailed && <ErrorText>{t.error.generic}</ErrorText>}
        </View>
      )}
      <View style={styles.links}>
        {/* Task 418: tell someone when and where, right after booking (as on the site, 413). */}
        {cancelled || moving ? null : (
          <Button
            kind="link"
            label={words.share}
            a11yLabel={t.visit.share}
            disabled={busy}
            onPress={() =>
              void shareSalon(
                visitShareMessage(
                  t.visit.shareText,
                  {
                    service: visit.service.name,
                    staff: visit.staff.displayName,
                    day,
                    time: visit.time,
                    salon: salon.name,
                    address: `${salon.addressLine}, ${salon.city}`,
                  },
                  directionsUrl(salon, 'web'),
                ),
                shareTools(),
                'message',
              ).then((result) =>
                setShareInfo(
                  result === 'copied'
                    ? t.visit.shareCopied
                    : result === 'failed'
                      ? t.visit.shareFailed
                      : '',
                ),
              )
            }
          />
        )}
        <Button kind="link" label={b.toVisits} disabled={busy} onPress={props.onVisits} />
      </View>
      {shareInfo ? (
        <Text role="status" style={[styles.muted, { textAlign: 'center' }]}>
          {shareInfo}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, marginRight: -16 },
  brand: {
    flex: 1,
    minWidth: 0,
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 2,
  },
  title: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  titleText: { flex: 1, minWidth: 0 },
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: colors.success,
  },
  mark: { fontSize: 22, color: colors.card },
  moved: { color: colors.success, fontSize: 15, fontWeight: '600' },
  big: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  faded: { color: colors.muted, textDecorationLine: 'line-through' },
  text: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  action: { flexGrow: 1, flexBasis: 120, maxWidth: '100%' },
  late: { gap: 8, marginTop: 8 },
  links: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: 20,
  },
});
