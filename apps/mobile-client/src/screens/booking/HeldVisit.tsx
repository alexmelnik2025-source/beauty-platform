import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { countdown } from '../../booking';
import { fill } from '../../i18n';
import { themedStyles } from '../../theme';
import { Button, Card, colors } from '../../ui';
import { useLargeText } from '../useLargeText';

/** How long the time is still kept for the client. */
export function HoldCountdown({ expiresAt, label }: { expiresAt: string; label: string }) {
  const large = useLargeText();
  const [time, setTime] = useState(() => countdown(expiresAt));
  useEffect(() => {
    const timer = setInterval(() => {
      if (Date.parse(expiresAt) <= Date.now()) {
        clearInterval(timer);
        setTime('0:00');
      } else {
        setTime(countdown(expiresAt));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return (
    <Text style={[styles.muted, large && { lineHeight: undefined }]}>{fill(label, { time })}</Text>
  );
}

/** The held time in four short lines: when, what, where; then "change" and the time left. */
export function HeldVisit(props: {
  when: string;
  details: string;
  place: string;
  move: string;
  heldFor: string;
  expiresAt: string;
  busy: boolean;
  onMove: () => void;
}) {
  const large = useLargeText();
  const fluid = large && { lineHeight: undefined };
  return (
    <Card>
      <Text testID="booking-selection" aria-live="polite" style={styles.when}>
        {props.when}
      </Text>
      <Text style={[styles.what, fluid]}>{props.details}</Text>
      <Text style={[styles.muted, fluid]}>{props.place}</Text>
      <View style={styles.row}>
        <View style={styles.move}>
          <Button kind="link" label={props.move} disabled={props.busy} onPress={props.onMove} />
        </View>
        <HoldCountdown expiresAt={props.expiresAt} label={props.heldFor} />
      </View>
    </Card>
  );
}

const styles = themedStyles(() => ({
  when: { color: colors.ink, fontSize: 19, fontWeight: '700' },
  what: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  muted: { flexShrink: 1, color: colors.muted, fontSize: 14, lineHeight: 20 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  move: { marginLeft: -8 },
}));
