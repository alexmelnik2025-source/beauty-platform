import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import type { ClientAppointment, Locale } from '../api';
import type { Dictionary } from '../i18n';
import { startsUpper, timeLeft } from '../timeLeft';
import { colors } from '../ui';
import { themedStyles } from '../theme';

/** How long until the visit, kept right while the screen stays open. */
export function useTimeLeft(
  visit: Pick<ClientAppointment, 'start' | 'date' | 'timezone'>,
  locale: Locale,
  t: Dictionary,
) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return timeLeft(visit, locale, t.units, now);
}

export function TimeLeftLabel(props: {
  visit: Pick<ClientAppointment, 'start' | 'date' | 'timezone'>;
  locale: Locale;
  t: Dictionary;
}) {
  const text = useTimeLeft(props.visit, props.locale, props.t);
  return text ? (
    <Text testID="time-left" style={visitLabel.label}>
      {startsUpper(text, props.locale)}
    </Text>
  ) : null;
}

/** The small grey label above the time of a visit. */
export const visitLabel = themedStyles(() => ({
  label: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    marginBottom: 2,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
    overflow: 'hidden',
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
    backgroundColor: colors.background,
  },
}));
