import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import {
  addDays,
  ApiError,
  todayIn,
  type ClientApi,
  type InvibWork,
  type Locale,
  type Slot,
} from '../../api';
import type { BookingPreset } from '../../booking';
import { API_URL } from '../../config';
import { errorText } from '../../errors';
import { formatPrice, ratingText, slotsByDay } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { searchWords } from '../../locales/searchWords';
import type { Place } from '../../location';
import { dayText, shortDistance } from '../../offers';
import { ReportButton } from '../../ReportButton';
import { durationText } from '../../salon';
import { themedStyles, useBranded } from '../../theme';
import { Button, Chip, colors, ErrorText, Heading, LoadingCards, Pressable } from '../../ui';
import { clockText } from '../../us';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { invibWords } from './invibWords';
import { WorkPhoto } from './WorkPhoto';

const DAYS_AHEAD = 6;
const TIMES = 6;

/** N24: one work of InVib — what it is, who did it, where, and the nearest times to have it. */
export function WorkScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  id: string;
  place: Place | null;
  onBack: () => void;
  onWork: (id: string) => void;
  onSalon: (salon: { slug: string; name: string }) => void;
  onBook: (salon: { slug: string; name: string }, preset: BookingPreset) => void;
}) {
  const { api, t, locale, id, place } = props;
  const styles = useBranded(sheet);
  const words = invibWords[locale];
  const [work, setWork] = useState<InvibWork | null>(null);
  const [error, setError] = useState<unknown>();
  const [before, setBefore] = useState(false);
  const [slots, setSlots] = useState<Slot[] | null>(null);

  const load = useCallback(async () => {
    setError(undefined);
    try {
      setWork(await withNetworkTimeout(api.invibWork(id, locale, place)));
    } catch (e) {
      setError(e);
    }
  }, [api, id, locale, place]);
  useEffect(() => void load(), [load]);

  const serviceId = work?.service?.id;
  const staffId = work?.specialist.id;
  const slug = work?.salon.slug;
  const today = work ? todayIn(work.salon.timezone) : '';
  useEffect(() => {
    if (!serviceId || !staffId || !slug) return;
    let active = true;
    // Without the times the work is still shown, and the booking finds them itself.
    void withNetworkTimeout(
      api.availability(slug, { serviceId, staffId, from: today, to: addDays(today, DAYS_AHEAD) }),
    )
      .then((found) => active && setSlots(found.slots))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, serviceId, staffId, slug, today]);
  const day = useMemo(() => (slots ? slotsByDay(slots)[0] : undefined), [slots]);

  if (!work)
    return (
      <ScrollView contentContainerStyle={styles.screen}>
        <View style={styles.top}>
          <Button kind="link" label={t.salon.back} onPress={props.onBack} />
        </View>
        {error === undefined ? (
          <LoadingCards label={t.loading} />
        ) : error instanceof ApiError && error.status === 404 ? (
          <Text role="status" style={styles.text}>
            {words.gone}
          </Text>
        ) : (
          <>
            <ErrorText>{errorText(error, t)}</ErrorText>
            <Button kind="secondary" label={t.retry} onPress={() => void load()} />
          </>
        )}
      </ScrollView>
    );

  const { salon, specialist, service } = work;
  const reading = { words: searchWords[locale], locale, timeZone: salon.timezone, today };
  const title = work.style?.name ?? service?.name ?? 'InVib';
  const url = before && work.beforeUrl ? work.beforeUrl : work.url;
  const placeLine = [
    salon.name,
    salon.distanceKm !== null && shortDistance(salon.distanceKm, locale, salon.timezone),
    ratingText(specialist, '★ {rating} ({n})', locale),
  ].filter(Boolean);
  const book = (at?: Slot) =>
    service &&
    props.onBook(salon, {
      serviceId: service.id,
      staffId: specialist.id,
      ...(at && { at, holdForGuest: true }),
      invibWork: {
        id: work.id,
        smallUrl: work.smallUrl,
        staffId: specialist.id,
        specialistName: specialist.name,
      },
    });
  return (
    <View style={styles.fill}>
      <ScrollView style={styles.fill} contentContainerStyle={styles.screen}>
        <View style={styles.top}>
          <Button kind="link" label={t.salon.back} onPress={props.onBack} />
        </View>
        <View>
          <Image
            accessible
            accessibilityRole="image"
            accessibilityLabel={
              work.beforeUrl ? `${title}, ${before ? words.before : words.after}` : title
            }
            source={{ uri: API_URL + url }}
            resizeMode={before ? 'contain' : 'cover'}
            style={[styles.photo, { aspectRatio: work.width / work.height || 1 }]}
          />
        </View>
        {work.beforeUrl ? (
          <View style={styles.chips}>
            {[false, true].map((old) => (
              <Chip
                key={String(old)}
                label={old ? words.before : words.after}
                pressed={before === old}
                onPress={() => setBefore(old)}
              />
            ))}
          </View>
        ) : null}
        <View style={styles.titleRow}>
          <View style={styles.title}>
            <Heading>{title}</Heading>
          </View>
          {service ? (
            <Text style={styles.price}>
              {formatPrice(service.priceGrosze, salon.currency, locale)}
            </Text>
          ) : null}
        </View>
        <View style={styles.tight}>
          <Text style={styles.name}>{specialist.name}</Text>
          <Pressable
            accessibilityRole="link"
            onPress={() => props.onSalon({ slug: salon.slug, name: salon.name })}
            style={styles.link}
          >
            <Text style={styles.linkText}>{placeLine.join(' · ')}</Text>
          </Pressable>
          {service ? (
            <Text style={styles.text}>
              {[service.name, durationText(service.durationMinutes, t.units)].join(' · ')}
            </Text>
          ) : null}
        </View>
        {day ? (
          <View style={styles.tight}>
            <Text style={styles.name}>{dayText(day.date, reading)}</Text>
            <View style={styles.chips}>
              {day.slots.slice(0, TIMES).map((slot) => {
                const clock = clockText(slot.time, locale, salon.timezone);
                return (
                  <Chip
                    key={slot.start}
                    label={clock}
                    a11yLabel={`${t.salon.book}: ${dayText(day.date, reading)}, ${clock}`}
                    pressed={false}
                    onPress={() => book(slot)}
                  />
                );
              })}
            </View>
          </View>
        ) : null}
        {work.others.length ? (
          <Row title={fill(words.others, { name: specialist.name })}>
            {work.others.map((other, i) => (
              <WorkPhoto
                key={other.id}
                url={other.smallUrl}
                label={`${fill(words.others, { name: specialist.name })}, ${i + 1}`}
                onPress={() => props.onWork(other.id)}
                style={styles.small}
              />
            ))}
          </Row>
        ) : null}
        {work.similar.length ? (
          <Row title={words.similar}>
            {work.similar.map((other) => {
              const price =
                other.priceGrosze === null
                  ? null
                  : formatPrice(other.priceGrosze, other.currency, locale);
              return (
                <View key={other.id} style={styles.similar}>
                  <WorkPhoto
                    url={other.smallUrl}
                    label={[other.specialistName, price].filter(Boolean).join(', ')}
                    onPress={() => props.onWork(other.id)}
                    style={styles.small}
                  />
                  <Text aria-hidden style={styles.caption}>
                    {other.specialistName}
                  </Text>
                  {price ? (
                    <Text aria-hidden style={styles.caption}>
                      {price}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </Row>
        ) : null}
        <ReportButton api={api} locale={locale} t={t} about={{ photoId: work.photoId }} />
      </ScrollView>
      {service ? (
        <View style={styles.footer}>
          <Button label={t.salon.book} onPress={() => book()} />
        </View>
      ) : null}
    </View>
  );
}

function Row(props: { title: string; children: ReactNode }) {
  const styles = useBranded(sheet);
  return (
    <View style={styles.tight}>
      <Text role="heading" aria-level={2} style={styles.name}>
        {props.title}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.row}>{props.children}</View>
      </ScrollView>
    </View>
  );
}

const sheet = themedStyles(() => ({
  fill: { flex: 1 },
  screen: { padding: 20, gap: 16 },
  top: { flexDirection: 'row', marginLeft: -8 },
  photo: { width: '100%', borderRadius: 16, backgroundColor: colors.salonPlaceholder },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  title: { flexGrow: 1, flexShrink: 1 },
  price: { fontSize: 20, fontWeight: '700', color: colors.ink },
  tight: { gap: 6 },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  text: { fontSize: 15, lineHeight: 21, color: colors.muted },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { fontSize: 15, color: colors.ink, textDecorationLine: 'underline' },
  row: { flexDirection: 'row', gap: 8 },
  small: { width: 120, height: 150 },
  similar: { width: 120, gap: 4 },
  caption: { fontSize: 14, color: colors.muted },
  footer: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.card,
  },
}));
