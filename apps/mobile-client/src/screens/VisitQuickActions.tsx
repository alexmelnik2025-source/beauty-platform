import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import type { ClientApi, ClientAppointment, Locale } from '../api';
import { errorText } from '../errors';
import { salonAddress } from '../format';
import type { Dictionary } from '../i18n';
import { visitCopy } from '../locales/visitCopy';
import { directionsUrl } from '../salon';
import { colors, ErrorText } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { SoftButton } from './booking/SoftButton';
import { useLargeText } from './useLargeText';
import { missingCalendarLink, visitCardWords } from './visitCardWords';

/** Opens a link outside the app and says under the buttons how it went. */
export function useVisitLink(props: {
  success: string;
  openError: string;
  missingError?: string;
  getUrl: () => string | undefined | Promise<string | undefined>;
  requestError?: (cause: unknown) => string;
}) {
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
    if (opening.current) return;
    opening.current = true;
    setBusy(true);
    setFeedback(null);
    try {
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
      setFeedback('success');
    } catch {
      setFeedback({ error: props.openError });
    } finally {
      opening.current = false;
      setBusy(false);
    }
  }

  return {
    busy,
    open,
    clear: () => setFeedback(null),
    message:
      feedback === 'success' ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
          {props.success}
        </Text>
      ) : feedback ? (
        <ErrorText>{feedback.error}</ErrorText>
      ) : null,
  };
}

/** "Route · Call · To calendar" in one row; only what this salon and visit have. */
export function VisitQuickActions(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visit: ClientAppointment;
  /** Hidden while another time is being picked: the file would have the old one. */
  calendar: boolean;
  disabled: boolean;
  onSessionEnded: () => void;
}) {
  const { api, t, locale, visit } = props;
  const { salon } = visit;
  const words = visitCardWords[locale];
  const large = useLargeText();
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
    calendar.clear();
    void route.open();
  }
  function openCalendar() {
    route.clear();
    void calendar.open();
  }
  const buttons = [
    salonAddress(salon) ? (
      <SoftButton key="route" outline label={words.route} busy={route.busy} onPress={openRoute} />
    ) : null,
    salon.phone ? (
      <SoftButton
        key="call"
        outline
        label={words.call}
        a11yLabel={`${words.call} ${salon.phone}`}
        onPress={() => void Linking.openURL(`tel:${salon.phone}`)}
      />
    ) : null,
    props.calendar ? (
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
  if (!buttons.length) return null;
  return (
    <View style={{ gap: 6 }}>
      <View style={[styles.row, large && { flexDirection: 'column', flexWrap: 'nowrap' }]}>
        {buttons.map((button) => (
          <View key={button.key} style={!large && styles.cell}>
            {button}
          </View>
        ))}
      </View>
      {route.message}
      {calendar.message}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { flexGrow: 1, flexBasis: 90, maxWidth: '100%' },
  muted: { color: colors.muted, fontSize: 14 },
});
