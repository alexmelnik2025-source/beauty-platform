import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { Locale, TimeAlternatives } from '../../api';
import { dayChip, formatDay, formatPrice, ratingText } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { PhotoThumbnail } from '../../SalonPhotos';
import { themedStyles, useBranded } from '../../theme';
import { Button, Card, colors, Pressable } from '../../ui';
import { clockText } from '../../us';
import { timeDiscount } from '../DiscountedTime';
import { useLargeText } from '../useLargeText';
import { lostWords } from './lostWords';

export type OtherTime = { start: string; date: string; time: string; staffId?: string };

/**
 * "Ten termin właśnie zajęto": the nearest times of the same specialist, the same hour with the
 * others, and the waiting list. Nothing is held until the client taps a time.
 */
export function LostTime(props: {
  t: Dictionary;
  locale: Locale;
  found: TimeAlternatives;
  service: string;
  /** Missing: the client had not chosen anyone. */
  staff?: { id: string; name: string };
  busy: boolean;
  onPick: (time: OtherTime) => void;
  onAll: () => void;
  /** The waiting list for exactly this time. */
  children: ReactNode;
}) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const { t, locale, found, staff, busy, onPick } = props;
  const words = lostWords[locale];
  const [waiting, setWaiting] = useState(false);
  const { lost, nearest, sameHour, timezone, currency } = found;
  const clock = (time: string) => clockText(time, locale, timezone);
  const name = staff?.name ?? t.book.anyStaff;
  const sameDay = nearest.every((time) => time.date === lost.date);
  const day = (date: string) => {
    const chip = dayChip(date, locale);
    return `${chip.weekday} ${chip.day}`;
  };
  return (
    <View style={{ gap: 14 }}>
      <Text style={[styles.muted, large && { lineHeight: undefined }]}>
        {[props.service, staff?.name, formatDay(lost.date, locale, timezone), clock(lost.time)]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      {found.stillFree ? (
        <Card>
          <Text style={styles.strong}>{words.stillFree}</Text>
          <Button
            label={clock(lost.time)}
            a11yLabel={`${formatDay(lost.date, locale, timezone)}, ${clock(lost.time)}`}
            disabled={busy}
            onPress={() => onPick({ ...lost, staffId: staff?.id })}
          />
        </Card>
      ) : null}
      {nearest.length ? (
        <View style={{ gap: 8 }}>
          <Text role="heading" aria-level={2} style={styles.strong}>
            {fill(sameDay ? words.sameDay : words.nearest, { name })}
          </Text>
          <View style={styles.times}>
            {nearest.map((time) => {
              const discount = timeDiscount(time.discountPercent);
              return (
                <Pressable
                  key={`${time.staffId}-${time.start}`}
                  accessibilityRole="button"
                  accessibilityLabel={[
                    formatDay(time.date, locale, timezone),
                    clock(time.time),
                    time.staffName,
                    formatPrice(time.priceGrosze, currency, locale),
                  ].join(', ')}
                  disabled={busy}
                  onPress={() => onPick(time)}
                  style={[styles.time, large && { flexBasis: '100%' }, busy && styles.off]}
                >
                  <Text style={styles.timeText}>
                    {time.date === lost.date ? '' : `${day(time.date)} · `}
                    {clock(time.time)}
                    {discount ? ` · ${discount}` : ''}
                  </Text>
                  {staff ? null : <Text style={styles.small}>{time.staffName}</Text>}
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      {sameHour.length ? (
        <View style={{ gap: 8 }}>
          <Text role="heading" aria-level={2} style={styles.strong}>
            {fill(words.others, { time: clock(lost.time) })}
          </Text>
          <View style={styles.list}>
            {sameHour.map((other, index) => {
              const time = other.times[0];
              if (!time) return null;
              const price = formatPrice(time.priceGrosze, currency, locale);
              const rating = ratingText(other, t.catalog.rating, locale);
              return (
                <View key={other.staffId} style={[styles.row, index > 0 && styles.divided]}>
                  {other.photoUrl ? (
                    <PhotoThumbnail url={other.photoUrl} size="service" />
                  ) : (
                    <View aria-hidden style={styles.avatar}>
                      <Text style={styles.strong}>{Array.from(other.name.trim())[0]}</Text>
                    </View>
                  )}
                  <View style={styles.who}>
                    <Text style={styles.strong}>{other.name}</Text>
                    {rating ? <Text style={styles.small}>{rating}</Text> : null}
                  </View>
                  <Text style={styles.strong}>{price}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${other.name}, ${clock(time.time)}, ${price}`}
                    disabled={busy}
                    onPress={() => onPick({ ...time, staffId: other.staffId })}
                    style={[styles.pick, busy && styles.off]}
                  >
                    <Text style={styles.pickText}>{clock(time.time)}</Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}
      {waiting ? (
        props.children
      ) : (
        <Card>
          <Text style={styles.strong}>{fill(words.only, { name, time: clock(lost.time) })}</Text>
          <Text style={styles.muted}>{words.notifyLead}</Text>
          <Button
            kind="secondary"
            label={words.notify}
            disabled={busy}
            onPress={() => setWaiting(true)}
          />
        </Card>
      )}
      <View style={{ alignItems: 'center' }}>
        <Button kind="link" label={words.all} disabled={busy} onPress={props.onAll} />
      </View>
    </View>
  );
}

const sheet = themedStyles(() => ({
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  small: { color: colors.muted, fontSize: 13 },
  strong: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  time: {
    flexGrow: 1,
    flexBasis: 92,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  timeText: { color: colors.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  off: { opacity: 0.6 },
  list: {
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  divided: { borderTopWidth: 1, borderTopColor: colors.line },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.soft,
  },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 80, minWidth: 0 },
  pick: {
    minHeight: 44,
    paddingHorizontal: 16,
    justifyContent: 'center',
    borderRadius: 22,
    backgroundColor: colors.accent,
  },
  pickText: { color: colors.onAccent, fontSize: 15, fontWeight: '700' },
}));
