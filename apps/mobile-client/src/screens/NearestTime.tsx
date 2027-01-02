import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, Locale, NearestTime as Found, PublicLocation } from '../api';
import type { BookingPreset } from '../booking';
import { parseInstant } from '../format';
import type { Dictionary } from '../i18n';
import { searchWords } from '../locales/searchWords';
import { dayText } from '../offers';
import { themedStyles, useBranded } from '../theme';
import { Button, Card, colors } from '../ui';
import { clockText } from '../us';
import { nearestWords } from './nearestWords';
import { useLargeText } from './useLargeText';

/**
 * "Najbliższy wolny termin": for the service booked most at this salon. Asked for separately, so
 * the page never waits for it; without a free time, or without an answer, there is no line.
 */
export function NearestTime(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  salon: PublicLocation;
  onBook: (preset: BookingPreset) => void;
}) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const { api, t, locale, salon } = props;
  const [found, setFound] = useState<Found | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setFound(null);
    void Promise.resolve()
      .then(() => api.nearestTime(salon.slug, { locale, signal: controller.signal }))
      .then((answer) => {
        if (!controller.signal.aborted) setFound(answer);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, salon.slug, locale]);

  const time = found?.nearest;
  // A kept answer may be older than the time itself.
  if (!found || !time || !(parseInstant(time.start) > Date.now())) return null;
  const when = `${dayText(time.date, {
    words: searchWords[locale],
    locale,
    timeZone: salon.timezone,
    today: found.today,
  })} ${clockText(time.time, locale, salon.timezone)}`;
  return (
    <Card>
      <View testID="nearest-time" style={[styles.row, large && styles.stack]}>
        <View style={large ? undefined : styles.text}>
          <Text style={styles.small}>{nearestWords[locale]}</Text>
          <Text style={styles.time}>
            {when} · {time.staffName}
          </Text>
        </View>
        <Button
          label={t.salon.bookService}
          a11yLabel={[t.salon.bookService, when, time.staffName, time.serviceName].join(', ')}
          onPress={() =>
            props.onBook({
              serviceId: time.serviceId,
              staffId: time.staffId,
              at: {
                start: time.start,
                date: time.date,
                time: time.time,
                staffIds: [time.staffId],
                discountPercent: time.discountPercent,
              },
              holdForGuest: true,
            })
          }
        />
      </View>
    </Card>
  );
}

const sheet = themedStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, gap: 2 },
  small: { color: colors.muted, fontSize: 14 },
  time: { color: colors.ink, fontSize: 17, fontWeight: '700' },
}));
