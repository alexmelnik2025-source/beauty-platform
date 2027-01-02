import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import type { ClientApi, ClientAppointment, Locale } from '../api';
import { errorText } from '../errors';
import { parseInstant } from '../format';
import type { Dictionary } from '../i18n';
import { visitCopy } from '../locales/visitCopy';
import { directionsUrl } from '../salon';
import { Button, colors, ErrorText } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { SoftButton } from './booking/SoftButton';
import { useLargeText } from './useLargeText';
import { missingCalendarLink, visitCardWords } from './visitCardWords';
import { formatPhone } from '../phone';
import { themedStyles } from '../theme';

/** Opens a link outside the app and says under the buttons how it went. */
type VisitLink = {
  success: string;
  openError: string;
  missingError?: string;
  getUrl: () => string | undefined | Promise<string | undefined>;
  requestError?: (cause: unknown) => string;
};

export function useVisitLink(props: VisitLink | { phone: string; openError: string }) {
  const opening = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<'success' | { error: string } | null>(null);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function open() {
    if (!mounted.current || opening.current) return;
    opening.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      if ('phone' in props) {
        await Linking.openURL(`tel:${props.phone}`);
        return;
      }
      let url: string | undefined;
      try {
        url = await props.getUrl();
      } catch (cause) {
        if (!mounted.current) return;
        setFeedback({ error: props.requestError?.(cause) ?? props.openError });
        return;
      }
      if (!mounted.current) return;
      if (!url?.trim()) {
        setFeedback({ error: props.missingError ?? props.openError });
        return;
      }
      url = url.trim();
      if (!['https:', 'http:'].includes(new URL(url).protocol)) throw new Error('Invalid link');
      if (Platform.OS === 'web') {
        const tab = window.open(url, '_blank');
        if (!tab) throw new Error('Popup blocked');
        tab.opener = null;
      } else {
        await Linking.openURL(url);
      }
      if (mounted.current) setFeedback('success');
    } catch {
      if (mounted.current) setFeedback({ error: props.openError });
    } finally {
      opening.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return {
    busy,
    open,
    clear: () => setFeedback(null),
    message:
      feedback === 'success' ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
          {'success' in props && props.success}
        </Text>
      ) : feedback ? (
        <ErrorText>{feedback.error}</ErrorText>
      ) : null,
  };
}

/**
 * "Route · Call · To calendar" in one row; only what this salon and visit have. Right before the
 * visit, when it can no longer be changed here, the route is the main button.
 */
type QuickActionsProps = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visit: ClientAppointment;
  /** Hidden while another time is being picked: the file would have the old one. */
  calendar: boolean;
  disabled: boolean;
  /** The way there and the phone are all that is left to do. */
  routeFirst?: boolean;
  onSessionEnded: () => void;
};

export function VisitQuickActions(props: QuickActionsProps) {
  const { visit, calendar } = props;
  const showCalendar =
    calendar && visit.status === 'confirmed' && parseInstant(visit.end) > Date.now();
  // Discard pending links when the visit changes or its calendar becomes unavailable.
  return (
    <Actions
      key={`${visit.id}:${visit.start}:${showCalendar}`}
      {...props}
      calendar={showCalendar}
    />
  );
}

function Actions(props: QuickActionsProps) {
  const { api, t, locale, visit } = props;
  const { salon } = visit;
  const words = visitCardWords[locale];
  const large = useLargeText();
  const phone = salon?.phone?.trim() ?? '';
  const call = useVisitLink({ phone, openError: visitCopy[locale].openLinkError });
  const route = useVisitLink({
    success: visitCopy[locale].directionsOpened,
    openError: visitCopy[locale].openLinkError,
    getUrl: () => directionsUrl(salon, Platform.OS),
  });
  const calendar = useVisitLink({
    success: visitCopy[locale].calendarOpened,
    openError: visitCopy[locale].openLinkError,
    missingError: missingCalendarLink[locale],
    getUrl: async () => (await withNetworkTimeout(api.calendarLink(visit.id)))?.url,
    requestError: (cause) => {
      if (!api.signedIn) props.onSessionEnded();
      return errorText(cause, t);
    },
  });
  /** One answer at a time: the row has a single line for it. */
  function openRoute() {
    call.clear();
    calendar.clear();
    void route.open();
  }
  function openCalendar() {
    call.clear();
    route.clear();
    void calendar.open();
  }
  const hasRoute = !!(salon?.addressLine?.trim() || salon?.city?.trim());
  const main = !!props.routeFirst && hasRoute;
  const buttons = [
    hasRoute && !main ? (
      <SoftButton key="route" outline label={words.route} busy={route.busy} onPress={openRoute} />
    ) : null,
    phone ? (
      <SoftButton
        key="call"
        outline
        label={words.call}
        a11yLabel={`${words.call} ${formatPhone(phone)}`}
        busy={call.busy}
        onPress={() => {
          route.clear();
          calendar.clear();
          void call.open();
        }}
      />
    ) : null,
    props.calendar && !main ? (
      <SoftButton
        key="calendar"
        outline
        label={words.calendar}
        busy={calendar.busy}
        disabled={props.disabled}
        onPress={openCalendar}
      />
    ) : null,
  ].filter((button) => button !== null);
  if (!main && !buttons.length) return null;
  return (
    <View style={{ gap: main ? 8 : 6 }}>
      {main ? <Button label={words.route} busy={route.busy} onPress={openRoute} /> : null}
      <View style={[styles.row, large && { flexDirection: 'column', flexWrap: 'nowrap' }]}>
        {buttons.map((button) => (
          <View key={button.key} style={!large && styles.cell}>
            {button}
          </View>
        ))}
      </View>
      {route.message}
      {call.message}
      {calendar.message}
    </View>
  );
}

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { flexGrow: 1, flexBasis: 90, maxWidth: '100%' },
  muted: { color: colors.muted, fontSize: 14 },
}));
