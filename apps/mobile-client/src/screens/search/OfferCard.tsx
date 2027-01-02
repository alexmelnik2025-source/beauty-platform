import { memo, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { API_URL } from '../../config';
import { formatPrice, ratingText } from '../../format';
import {
  cardSkills,
  dayText,
  lower,
  shortDistance,
  skillNames,
  timeLabel,
  type Offer,
  type OfferTime,
  type Reading,
} from '../../offers';
import { fill, type Dictionary } from '../../i18n';
import { durationText, specialtyText } from '../../salon';
import { hasPhotoUrl } from '../../SalonPhotos';
import { themedStyles, useTheme } from '../../theme';
import { Button, colors, Pressable } from '../../ui';
import { clockText } from '../../us';
import { timeDiscount } from '../DiscountedTime';
import { wrapText } from '../profile/text';
import { useSingleTap } from '../profile/useSingleTap';
import { useLargeText } from '../useLargeText';
import { Heart, Picture } from './parts';

const STARS = '★ {rating} ({n})';
type Zoned = Omit<Reading, 'timeZone' | 'today'>;

/** One specialist with the service that was asked for: a time goes straight to the summary. */
export const OfferCard = memo(function OfferCard(props: {
  offer: Offer;
  t: Dictionary;
  reading: Zoned;
  today: string;
  /** The skills that were asked for and the day that was chosen. */
  skills?: readonly string[];
  date?: string;
  onTime: (offer: Offer, time: OfferTime) => void;
  onSalon: (offer: Offer) => void;
  /** "Więcej w tym salonie": everybody there who fits the search. */
  onMore?: (offer: Offer) => void;
}) {
  useTheme();
  const large = useLargeText();
  const { offer, t, today } = props;
  const reading: Reading = { ...props.reading, timeZone: offer.salon.timezone, today };
  const { words, locale } = reading;
  // The price belongs to the service that was looked for, never to some other one.
  const price =
    offer.matchedBy === 'service'
      ? formatPrice(offer.service.priceGrosze, offer.salon.currency, locale)
      : null;
  const service = [offer.service.name, durationText(offer.service.durationMinutes, t.units)].join(
    ' · ',
  );
  const place = [
    offer.salon.name,
    offer.distanceKm !== null && shortDistance(offer.distanceKm, locale, offer.salon.timezone),
  ]
    .filter(Boolean)
    .join(' · ');
  const stars = ratingText(offer, STARS, locale);
  const about = [stars, ...skillNames(cardSkills(offer, props.skills), words)]
    .filter(Boolean)
    .join(' · ');
  const openSalon = useSingleTap(() => props.onSalon(offer));
  return (
    <View role="article" aria-label={offer.specialistName} style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[offer.specialistName, price, service, place, about]
          .filter(Boolean)
          .join(', ')}
        accessibilityHint={t.catalog.open}
        onPress={openSalon}
        style={[styles.top, large && styles.stack]}
      >
        <Picture
          url={offer.workPhotoUrl ?? offer.specialistPhotoUrl}
          name={offer.specialistName}
          size={88}
        />
        <View style={large ? styles.wide : styles.facts}>
          <View style={styles.nameRow}>
            <Text style={[styles.name, !large && { flexShrink: 1 }]}>{offer.specialistName}</Text>
            {price ? <Text style={styles.name}>{price}</Text> : null}
          </View>
          <Text style={styles.service}>{service}</Text>
          <Text style={styles.small}>{place}</Text>
          {about ? <Text style={styles.small}>{about}</Text> : null}
        </View>
      </Pressable>
      {offer.times.length ? (
        <View style={[styles.times, large && styles.stack]}>
          {offer.times.slice(0, 3).map((time) => (
            <TimeButton
              key={time.start}
              time={time}
              label={timeLabel(time, props.date, reading)}
              a11yLabel={[
                offer.specialistName,
                offer.service.name,
                lower(dayText(time.date, reading)) +
                  ' ' +
                  clockText(time.time, locale, reading.timeZone),
                offer.matchedBy === 'service' &&
                  formatPrice(time.priceGrosze, offer.salon.currency, locale),
              ]
                .filter(Boolean)
                .join(', ')}
              discount={t.visit.discount}
              wide={large}
              onPress={() => props.onTime(offer, time)}
            />
          ))}
        </View>
      ) : (
        <Text style={styles.small}>{words.noTimes}</Text>
      )}
      {offer.moreInSalon > 0 && props.onMore ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => props.onMore?.(offer)}
          style={styles.more}
        >
          <Text style={styles.moreText}>
            {fill(words.moreHere, { n: String(offer.moreInSalon) })} ›
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
});

function TimeButton(props: {
  time: OfferTime;
  label: string;
  a11yLabel: string;
  discount: string;
  wide: boolean;
  onPress: () => void;
}) {
  const press = useSingleTap(props.onPress);
  const discount = timeDiscount(props.time.discountPercent);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        discount ? `${props.a11yLabel}, ${props.discount} ${discount}` : props.a11yLabel
      }
      onPress={press}
      style={({ pressed }) => [
        styles.time,
        props.wide ? styles.wide : styles.equal,
        pressed && { opacity: 0.6 },
      ]}
    >
      <Text style={styles.timeText}>{props.label}</Text>
      {discount ? <Text style={styles.discount}>{discount}</Text> : null}
    </Pressable>
  );
}

/** A specialist looked for by name: who it is, three works and the nearest time. */
export const SpecialistCard = memo(function SpecialistCard(props: {
  offer: Offer;
  t: Dictionary;
  reading: Zoned;
  today: string;
  date?: string;
  /** Null: nobody is signed in, or the hearts are not known. */
  saved: boolean | null;
  saving: boolean;
  onHeart: (staffId: string) => void;
  onBook: (offer: Offer) => void;
  onSalon: (offer: Offer) => void;
}) {
  useTheme();
  const large = useLargeText();
  const { offer, t, today } = props;
  const reading: Reading = { ...props.reading, timeZone: offer.salon.timezone, today };
  const { words, locale } = reading;
  const who = [specialtyText(offer, t.specialty), offer.salon.name].filter(Boolean).join(' · ');
  const about = [
    ratingText(offer, STARS, locale),
    offer.distanceKm !== null && shortDistance(offer.distanceKm, locale, offer.salon.timezone),
  ]
    .filter(Boolean)
    .join(' · ');
  const [time] = offer.times;
  const when =
    time &&
    `${lower(dayText(time.date, reading))} ${clockText(time.time, locale, reading.timeZone)}`;
  const openSalon = useSingleTap(() => props.onSalon(offer));
  const book = useSingleTap(() => props.onBook(offer));
  return (
    <View role="article" aria-label={offer.specialistName} style={styles.card}>
      <View style={styles.person}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[offer.specialistName, who, about].filter(Boolean).join(', ')}
          accessibilityHint={t.catalog.open}
          onPress={openSalon}
          style={[styles.top, styles.equal, large && styles.stack]}
        >
          <Picture url={offer.specialistPhotoUrl} name={offer.specialistName} size={74} round />
          <View style={large ? styles.wide : styles.facts}>
            <Text style={styles.name}>{offer.specialistName}</Text>
            <Text style={styles.small}>{who}</Text>
            {about ? <Text style={styles.small}>{about}</Text> : null}
          </View>
        </Pressable>
        {props.saved !== null ? (
          <Heart
            saved={props.saved}
            name={offer.specialistName}
            t={t}
            busy={props.saving}
            onPress={() => props.onHeart(offer.staffId)}
          />
        ) : null}
      </View>
      {offer.works.length ? (
        <View style={styles.works}>
          {offer.works.slice(0, 3).map((work) => (
            <Work
              key={work.id}
              url={work.url}
              label={work.caption?.trim() || `${t.salon.portfolio}: ${offer.specialistName}`}
            />
          ))}
        </View>
      ) : null}
      <Text style={when ? styles.nearest : styles.small}>
        {when ? fill(words.nearest, { when }) : words.noTimes}
      </Text>
      <Button
        label={t.bonuses.book}
        a11yLabel={`${t.bonuses.book}: ${offer.specialistName}`}
        onPress={book}
      />
    </View>
  );
});

function Work({ url, label }: { url: string; label: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <View style={styles.work} accessible accessibilityRole="image" accessibilityLabel={label}>
      {hasPhotoUrl(url) && !failed ? (
        <Image
          accessible={false}
          source={{ uri: API_URL + url }}
          onError={() => setFailed(true)}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 12,
  },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  stack: { flexDirection: 'column' },
  facts: { flex: 1, minWidth: 0, gap: 3 },
  wide: { alignSelf: 'stretch', gap: 3 },
  nameRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  name: { ...wrapText, color: colors.ink, fontSize: 18, fontWeight: '700' },
  service: { ...wrapText, color: colors.ink, fontSize: 15 },
  small: { ...wrapText, color: colors.muted, fontSize: 15 },
  times: { flexDirection: 'row', gap: 8 },
  equal: { flex: 1, minWidth: 0 },
  time: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  timeText: {
    ...wrapText,
    textAlign: 'center',
    color: colors.ink,
    fontSize: 16,
    fontWeight: '700',
  },
  discount: { color: colors.muted, fontSize: 12 },
  more: { justifyContent: 'center' },
  moreText: { ...wrapText, color: colors.ink, fontSize: 15, fontWeight: '600' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  works: { flexDirection: 'row', gap: 8 },
  work: {
    flex: 1,
    maxWidth: '32%',
    aspectRatio: 1,
    overflow: 'hidden',
    borderRadius: 12,
    backgroundColor: colors.salonPlaceholder,
  },
  nearest: { ...wrapText, color: colors.ink, fontSize: 15, fontWeight: '600' },
}));
