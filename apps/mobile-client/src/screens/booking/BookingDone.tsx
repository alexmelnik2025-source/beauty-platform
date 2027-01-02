import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { BackHandler, Linking, Platform, Text, View } from 'react-native';
import {
  ApiError,
  type BookingConfirmed,
  type ClientApi,
  type Locale,
  type PublicLocation,
} from '../../api';
import { bookedVisitApi, visitPrice } from '../../bookedVisit';
import { API_URL } from '../../config';
import { formFailure, isNetworkError } from '../../errors';
import { FormFeedback } from '../../FormFeedback';
import { formatDay, formatPrice, visitActions, salonAddress } from '../../format';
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
import { AppliedPromo, PromoRow, PromoSheet } from './PromoCode';
import { promoDiscount, promoWords } from './promoWords';
import { useFocusHeading } from './BookingStepLayout';
import { withTax } from '../../clientTax';
import { SoftButton } from './SoftButton';
import { formatPhone } from '../../phone';
import { clockText } from '../../us';
import { themedStyles } from '../../theme';

/** The last screen of the booking: the visit can still be changed or cancelled right here. */
type BookingDoneProps = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  salon: PublicLocation;
  booked: BookingConfirmed;
  /** false: the visit is booked, but the answer that signs the client in was lost. */
  signedIn?: boolean;
  products: Pick<ComponentProps<typeof BookedProducts>, 'chosen' | 'result' | 'nameOf'>;
  /** The visit is not the one the list of visits may already show. */
  onChanged: () => void;
  onSessionEnded: () => void;
  onClose: () => void;
  onVisits: () => void;
};

function hasVisitDetails(visit: BookingConfirmed['appointment']) {
  return !!(
    visit?.id?.trim() &&
    visit.status &&
    visit.service?.name &&
    visit.staff?.displayName &&
    visit.date &&
    visit.time
  );
}

export function BookingDone(props: BookingDoneProps) {
  const { booked, t, locale } = props;
  const visit = booked?.appointment;
  const salonZone = props.salon.timezone;
  if (!hasVisitDetails(visit) || !booked.manageToken?.trim()) {
    return (
      <View style={styles.screen}>
        <Button kind="link" label="×" a11yLabel={t.salon.closePhoto} onPress={props.onClose} />
        <ErrorText>{t.error.generic}</ErrorText>
        {visit?.time && visit.date ? (
          <Text style={styles.big}>
            {clockText(visit.time, locale, salonZone)} · {formatDay(visit.date, locale, salonZone)}
          </Text>
        ) : null}
        <Button label={t.book.toVisits} onPress={props.onVisits} />
      </View>
    );
  }
  return <VisitDetails key={visit.id} {...props} />;
}

function VisitDetails(props: BookingDoneProps) {
  const { api, t, locale, salon, booked, onChanged, onSessionEnded } = props;
  const b = t.book;
  const words = bookingDoneWords[locale];
  const large = useLargeText();
  const muted = [styles.muted, large && { lineHeight: undefined }];
  const text = [styles.text, large && { lineHeight: undefined }];
  const [visit, setVisit] = useState(booked.appointment);
  const access = useMemo(
    () => bookedVisitApi(api, booked.manageToken, onSessionEnded),
    [api, booked.manageToken, onSessionEnded],
  );
  const [calendarInfo, setCalendarInfo] = useState<'opened' | 'error'>();
  const calendarRequest = useRef<symbol | null>(null);
  useEffect(
    () => () => {
      calendarRequest.current = null;
    },
    [],
  );

  async function openCalendar() {
    if (calendarRequest.current) return;
    const request = Symbol();
    calendarRequest.current = request;
    setCalendarInfo(undefined);
    try {
      await Linking.openURL(
        `${API_URL}/v1/public/appointments/${encodeURIComponent(booked.manageToken)}/calendar.ics`,
      );
      if (calendarRequest.current === request) setCalendarInfo('opened');
    } catch {
      if (calendarRequest.current === request) setCalendarInfo('error');
    } finally {
      if (calendarRequest.current === request) calendarRequest.current = null;
    }
  }

  const [mapFailed, setMapFailed] = useState(false);
  // Task 418: what "Udostępnij wizytę" says after it ran (copied, failed).
  const [shareInfo, setShareInfo] = useState('');

  const [promoOpen, setPromoOpen] = useState(false);
  const [promoReplaced, setPromoReplaced] = useState(false);
  // The answer about a code was lost: it may already be on the visit.
  const promoUncertain = useRef(false);

  function checkUpdate(updated: typeof visit) {
    if (!hasVisitDetails(updated) || updated.id !== visit.id) {
      throw new ApiError(500, 'Invalid appointment update');
    }
  }

  function changed(updated: typeof visit) {
    checkUpdate(updated);
    // Moved to a time with a bigger discount: the server took the code off.
    setPromoReplaced(
      updated.start !== visit.start &&
        !!visit.promoCode &&
        !updated.promoCode &&
        updated.status === 'confirmed',
    );
    setVisit(updated);
    // Both messages were about the previous time.
    calendarRequest.current = null;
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

  function promoApplied(updated: typeof visit) {
    checkUpdate(updated);
    promoUncertain.current = false;
    setPromoReplaced(false);
    setVisit(updated);
    setPromoOpen(false);
    onChanged();
  }
  /** Rejects with the reason; the window shows it at the field. */
  async function applyPromo(code: string) {
    if (changing.current) return;
    changing.current = true;
    changes.setBusy(true);
    changes.setError(null);
    const read = () => withNetworkTimeout(access.appointment(visit.id));
    try {
      if (promoUncertain.current) {
        const fresh = await read();
        if (fresh.promoCode) return promoApplied(fresh);
      }
      promoApplied(await withNetworkTimeout(access.applyPromo(visit.id, code)));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        // Without the session the server takes no codes: the row goes away, with a reason.
        setPromoOpen(false);
        return changes.setError({ message: b.signInLead });
      }
      if (e instanceof ApiError && e.code === 'TOO_LATE_TO_CHANGE') {
        setPromoOpen(false);
        setVisit({ ...visit, canChange: false });
        return changes.setError({ message: t.visit.tooLate });
      }
      if (
        isNetworkError(e) ||
        (e instanceof ApiError && (e.status >= 500 || e.code === 'VERSION_CONFLICT'))
      ) {
        promoUncertain.current = true;
        const fresh = await read().catch(() => null);
        if (fresh?.promoCode) return promoApplied(fresh);
      }
      throw e;
    } finally {
      changing.current = false;
      changes.setBusy(false);
    }
  }
  function closePromo() {
    if (changing.current) return;
    setPromoOpen(false);
    if (promoUncertain.current) void refresh();
  }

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

  const salonZone = salon.timezone;
  // Only when the screen opens: a later change has its own status line.
  const heading = useFocusHeading('');
  const cancelled = visit.status === 'cancelled';
  const actions = visitActions(visit);
  const waiting = visit.awaitingApproval;
  const day = formatDay(visit.date, locale, salonZone);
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
          <Heading ref={heading}>
            {cancelled ? t.visit.cancelled : waiting ? b.doneTitleWaiting : b.doneTitle}
          </Heading>
          {cancelled ? null : <Text style={muted}>{waiting ? b.doneLeadWaiting : b.doneLead}</Text>}
        </View>
      </View>
      {!cancelled && changes.done ? (
        <Text role="status" aria-live="polite" style={styles.moved}>
          {changes.done}
        </Text>
      ) : null}
      {!cancelled && promoReplaced ? (
        <Text role="status" aria-live="polite" style={text}>
          {promoWords[locale].replaced}
        </Text>
      ) : null}
      <Card>
        <Text style={[styles.big, cancelled && styles.faded]}>
          {clockText(visit.time, locale, salonZone)} · {day}
        </Text>
        <Text style={text}>
          {visit.service.name} · {visit.staff.displayName} ·{' '}
          {withTax(formatPrice(visitPrice(visit), visit.currency, locale), visit.plusTax, locale)}
        </Text>
        <Text style={muted}>{salonAddress(salon)}</Text>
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
              <Text style={muted}>{t.visit.tooLateHint}</Text>
            )}
            {salon.phone ? (
              <SoftButton
                label={`${t.visit.callSalon} ${formatPhone(salon.phone)}`}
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
      {cancelled ? null : visit.promoCode ? (
        <AppliedPromo
          locale={locale}
          code={visit.promoCode.code}
          discount={promoDiscount(visit.promoCode, visit.service.priceGrosze, locale)}
          friend={visit.promoCode.referral === true}
        />
      ) : actions.move && !moving && !asking && access.canUsePromo() ? (
        <>
          <PromoRow locale={locale} disabled={busy} onPress={() => setPromoOpen(true)} />
          {promoOpen ? (
            <PromoSheet t={t} locale={locale} apply={applyPromo} close={closePromo} />
          ) : null}
        </>
      ) : null}
      {cancelled || waiting || moving ? null : (
        <View style={{ gap: 4 }}>
          <Button
            label={t.visit.addToCalendar}
            disabled={busy}
            onPress={() => void openCalendar()}
          />
          {calendarInfo === 'opened' && (
            <Text role="status" style={muted}>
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
      {props.signedIn === false ? (
        <View style={{ gap: 4 }}>
          <Text style={muted}>{b.signInLead}</Text>
          <Button kind="secondary" label={b.signInButton} onPress={props.onVisits} />
        </View>
      ) : null}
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
                    time: clockText(visit.time, locale, salonZone),
                    salon: salon.name,
                    address: salonAddress(salon),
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
        <Text role="status" style={[muted, { textAlign: 'center' }]}>
          {shareInfo}
        </Text>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, marginRight: -16 },
  brand: {
    flex: 1,
    minWidth: 0,
    color: colors.ink,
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
}));
