import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
} from 'react';
import {
  AccessibilityInfo,
  Image,
  Linking,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import type { ClientApi, DirectorySalon, Locale, SpokenLanguage } from './api';
import { API_URL } from './config';
import { formatPrice } from './format';
import { fill, type Dictionary } from './i18n';
import { hasCoordinates } from './location';
import { mapHeight, mapLayout, MARKER_SIZE } from './map';
import { OpenNow, SalonRating, subscribeToClock } from './OpenNow';
import { addressText, salonNow } from './salon';
import { Button, colors, Pressable } from './ui';

function focusSalonHeading(heading: ComponentRef<typeof View> | null) {
  if (!heading) return;
  if (Platform.OS === 'web') heading.focus();
  else AccessibilityInfo.sendAccessibilityEvent(heading, 'focus');
}

/**
 * Task 160: the catalogue's map (OpenStreetMap tiles, free). A tap on a marker opens a small
 * card: photo, name, address, how many specialists speak the chosen language, whether there is
 * a free time today, "Umów" → the salon's page.
 */
export const SalonMap = memo(function SalonMap(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  salons: DirectorySalon[];
  visible: boolean;
  /** Task 192: the languages chosen in the catalogue (any of them). */
  languages: SpokenLanguage[];
  onOpen: (salon: DirectorySalon) => void;
  /** A salon detail page already identifies its pin. Tapping it opens directions. */
  directionsOnly?: boolean;
}) {
  const { t, directionsOnly, onOpen, languages } = props;
  const heading = useRef<ComponentRef<typeof View>>(null);
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [availability, setAvailability] = useState<{
    slug: string;
    date: string;
    free: boolean;
  } | null>(null);
  const [tiles, setTiles] = useState<{ attempt: number; failed: string[] }>({
    attempt: 0,
    failed: [],
  });
  const { fontScale } = useWindowDimensions();
  const points = useMemo(() => props.salons.filter(hasCoordinates), [props.salons]);
  const height = width > 0 ? mapHeight(width, points.length) : 300;
  const layout = useMemo(() => mapLayout(points, width, height), [points, width, height]);
  // Keep errors for tiles still on screen when the search area changes.
  useEffect(() => {
    setTiles((current) => {
      const visible = current.failed.filter((key) =>
        layout?.tiles.some((tile) => tile.key === key),
      );
      return visible.length === current.failed.length ? current : { ...current, failed: visible };
    });
  }, [layout]);
  const offline = layout?.tiles.some((tile) => tiles.failed.includes(tile.key));
  const hasMarkers = Boolean(layout?.markers.length);
  const salon = points.find((s) => s.slug === selected) ?? null;

  useEffect(() => {
    focusSalonHeading(heading.current);
  }, [salon?.slug]);

  const activeSlug = props.visible ? salon?.slug : undefined;
  const price =
    salon?.priceFromGrosze == null
      ? null
      : formatPrice(salon.priceFromGrosze, salon.currency, props.locale);
  const timezone = salon?.timezone;
  const getDay = () => {
    if (!timezone) return null;
    try {
      return salonNow(Date.now(), timezone).date;
    } catch {
      // A malformed directory time zone must not prevent opening the salon.
      return null;
    }
  };
  const today = useSyncExternalStore(
    timezone ? subscribeToClock : () => () => undefined,
    getDay,
    getDay,
  );
  const freeToday =
    availability && availability.slug === activeSlug && availability.date === today
      ? availability.free
      : null;
  useEffect(() => {
    setAvailability(null);
    if (!activeSlug || !today) return;
    const controller = new AbortController();
    const options = { locale: props.locale, signal: controller.signal };
    const load = async () => {
      let res = await props.api.freeToday(activeSlug, options);
      // The public cache can outlive the salon's local day.
      if (!options.signal.aborted && res.date && res.date !== today)
        res = await props.api.freeToday(activeSlug, { ...options, refresh: true });
      if (
        options.signal.aborted ||
        (res.date !== undefined && res.date !== today) ||
        !Array.isArray(res.staffIds) ||
        !res.staffIds.every((id) => typeof id === 'string' && id.trim())
      )
        return;
      setAvailability({ slug: activeSlug, date: today, free: res.staffIds.length > 0 });
    };
    void load().catch(() => undefined);
    return () => controller.abort();
  }, [props.api, props.locale, activeSlug, today]);

  // A salon filtered away closes its card.
  useEffect(() => {
    if (selected && !salon) setSelected(null);
  }, [salon, selected]);

  const { attempt } = tiles;
  const tileImages = useMemo(
    () =>
      layout?.tiles.map((tile) => (
        <Image
          key={`${attempt}/${tile.key}`}
          accessible={false}
          source={{ uri: tile.url }}
          style={[styles.tile, { left: tile.x, top: tile.y }]}
          onError={() =>
            setTiles((current) =>
              current.attempt !== attempt || current.failed.includes(tile.key)
                ? current
                : { ...current, failed: [...current.failed, tile.key] },
            )
          }
        />
      )),
    [attempt, layout],
  );
  const speakingText = useCallback(
    (n: number) =>
      fill(t.catalog.speakingStaff, {
        language: languages.map((l) => t.spoken[l]).join(', '),
        n: String(n),
      }),
    [languages, t],
  );
  const markers = useMemo(
    () =>
      layout?.markers.map(({ item, x, y }) => {
        const on = item.slug === selected;
        const speaking = languages.length > 0 ? item.staffSpeaking : null;
        return (
          <Pressable
            key={item.slug}
            accessibilityRole={directionsOnly ? 'link' : 'button'}
            accessibilityLabel={[
              fill(t.catalog.marker, { name: item.name }),
              speaking && speakingText(speaking),
              directionsOnly && t.salon.directions,
            ]
              .filter(Boolean)
              .join(', ')}
            accessibilityState={directionsOnly ? undefined : { selected: on }}
            aria-pressed={directionsOnly ? undefined : on}
            onPress={() => {
              if (directionsOnly) onOpen(item);
              else if (on) focusSalonHeading(heading.current);
              else setSelected(item.slug);
            }}
            style={[styles.marker, { left: x - MARKER_SIZE / 2, top: y - MARKER_SIZE / 2 }]}
          >
            <View style={[styles.pin, on && styles.pinOn]}>
              {speaking ? <Text style={styles.markerText}>{speaking}</Text> : null}
            </View>
          </Pressable>
        );
      }),
    [layout, selected, languages, t, directionsOnly, onOpen, speakingText],
  );

  return (
    <View style={{ gap: 10 }}>
      <View
        role="region"
        aria-label={t.catalog.mapTitle}
        style={[styles.map, { minHeight: height }]}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      >
        {tileImages}
        {markers}
        {width > 0 && (!hasMarkers || offline) ? (
          <View
            style={[
              styles.empty,
              hasMarkers
                ? { marginTop: height, backgroundColor: colors.soft }
                : { minHeight: height },
            ]}
            pointerEvents="none"
          >
            <Text
              role={offline && !props.directionsOnly ? 'alert' : 'status'}
              style={styles.emptyText}
            >
              {offline ? t.catalog.mapOffline : t.catalog.mapEmpty}
            </Text>
          </View>
        ) : null}
      </View>
      {salon ? (
        <View
          role="region"
          aria-label={salon.name}
          style={[styles.card, (width < 360 || fontScale > 1) && { flexDirection: 'column' }]}
        >
          {salon.photoUrl ? (
            <Image
              source={{ uri: `${API_URL}${salon.photoUrl}` }}
              accessible={false}
              aria-hidden
              style={styles.photo}
            />
          ) : null}
          <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 4 }}>
            <View
              ref={heading}
              role="heading"
              aria-level={2}
              accessible
              accessibilityLabel={salon.name}
              tabIndex={Platform.OS === 'web' ? -1 : undefined}
            >
              <Text style={styles.name}>{salon.name}</Text>
            </View>
            <Text style={styles.small}>{addressText(salon)}</Text>
            {today && <OpenNow salon={salon} t={t} locale={props.locale} />}
            <SalonRating salon={salon} t={t} locale={props.locale} style={styles.small} />
            {props.languages.length > 0 && salon.staffSpeaking ? (
              <Text style={styles.small}>{speakingText(salon.staffSpeaking)}</Text>
            ) : null}
            {price && price !== '—' ? (
              <Text style={styles.small}>{fill(t.catalog.priceFrom, { price })}</Text>
            ) : null}
            {freeToday !== null ? (
              <Text style={[styles.small, freeToday && styles.free]}>
                {freeToday ? `● ${t.catalog.freeToday}` : t.catalog.notFreeToday}
              </Text>
            ) : null}
            <View style={{ marginTop: 6 }}>
              <Button
                label={t.salon.book}
                a11yLabel={`${t.salon.book}: ${salon.name}`}
                onPress={() => props.onOpen(salon)}
              />
            </View>
          </View>
        </View>
      ) : hasMarkers && !offline && !props.directionsOnly ? (
        <Text style={styles.small}>{t.catalog.mapHint}</Text>
      ) : null}
      {offline ? (
        <Button
          kind="secondary"
          label={t.retry}
          a11yLabel={props.directionsOnly ? t.catalog.mapTitle + ', ' + t.retry : t.retry}
          onPress={() => {
            setTiles((current) => ({ attempt: current.attempt + 1, failed: [] }));
          }}
        />
      ) : null}
      <Pressable
        accessibilityLabel="OpenStreetMap"
        accessibilityRole="link"
        onPress={() =>
          void Linking.openURL('https://www.openstreetmap.org/copyright').catch(() => undefined)
        }
        style={styles.credit}
      >
        <Text style={styles.creditText}>© OpenStreetMap</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  map: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: colors.soft,
    position: 'relative',
  },
  tile: { position: 'absolute', width: 256, height: 256 },
  marker: {
    position: 'absolute',
    width: MARKER_SIZE,
    height: MARKER_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pin: {
    minWidth: 24,
    minHeight: 24,
    borderRadius: 12,
    backgroundColor: colors.mapPin,
    borderWidth: 3,
    borderColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinOn: { minWidth: 30, minHeight: 30, borderRadius: 15, backgroundColor: colors.ink },
  markerText: { color: colors.card, fontSize: 11, fontWeight: '700' },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    color: colors.ink,
    fontSize: 14,
    backgroundColor: colors.mapOverlay,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    textAlign: 'center',
    maxWidth: '85%',
  },
  credit: {
    minHeight: 44,
    minWidth: 44,
    alignSelf: 'flex-end',
    justifyContent: 'center',
    backgroundColor: colors.card,
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  creditText: { fontSize: 10, color: colors.muted },
  card: {
    flexDirection: 'row',
    gap: 12,
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 12,
  },
  photo: { width: 72, height: 72, borderRadius: 10 },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  small: { color: colors.muted, fontSize: 14 },
  free: { color: colors.open, fontWeight: '600' },
});
