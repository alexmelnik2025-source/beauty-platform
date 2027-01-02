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
  Keyboard,
  Linking,
  Platform,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type ViewStyle,
} from 'react-native';
import type { ClientApi, DirectorySalon, Locale, SpokenLanguage } from './api';
import { API_URL } from './config';
import { formatPrice } from './format';
import { fill, type Dictionary } from './i18n';
import { clientLocation } from './clientLocation';
import { hasCoordinates, type Place } from './location';
import {
  cameraAt,
  cameraLayout,
  mapHeight,
  mapLayout,
  MAP_PAD,
  MARKER_SIZE,
  MAX_ZOOM,
  MIN_ZOOM,
  moveCamera,
  pointOnMap,
  zoomCamera,
  type MapCamera,
  type MapShift,
} from './map';
import { mapWords } from './mapWords';
import { OpenNow, SalonRating, subscribeToClock } from './OpenNow';
import { addressText, salonNow } from './salon';
import { LocationArrow } from './screens/home/icons/LocationArrow';
import { Button, colors, Pressable } from './ui';
import { themedStyles, useTheme } from './theme';

function focusSalonHeading(heading: ComponentRef<typeof View> | null) {
  if (!heading) return;
  if (Platform.OS === 'web') heading.focus();
  else AccessibilityInfo.sendAccessibilityEvent(heading, 'focus');
}

/** Finger movement in pixels that turns a tap into a map drag. */
const DRAG_START = 6;
/** A finger rolls a little while it taps: a touch this short and this still is a tap, not a drag. */
const TAP_MOVE = 14;
const TAP_MS = 350;
/** How far from the middle of a pin a tap still chooses it. */
const TAP_REACH = 34;
/** The street level the map opens at around the client. */
const PLACE_ZOOM = 14;
/** The client's place widens the first view only when the salons stay readable. */
const NEARBY_ZOOM = 9;

/** The middle of the fingers on the map and how far apart they are (0 for one finger). */
function fingers(event: GestureResponderEvent) {
  const touches = event.nativeEvent.touches;
  const [a, b] = touches;
  if (!a) return null;
  if (!b) return { count: 1, x: a.pageX, y: a.pageY, gap: 0 };
  return {
    count: 2,
    x: (a.pageX + b.pageX) / 2,
    y: (a.pageY + b.pageY) / 2,
    gap: Math.max(1, Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY)),
  };
}

/**
 * Task 160: the catalogue's map (OpenStreetMap tiles, free). A tap on a marker opens a small
 * card: photo, name, address, how many specialists speak the chosen language, whether there is
 * a free time today, "Umów" → the salon's page. One finger moves the map, two zoom it; the blue
 * dot is the client. The map of a single salon stays still, so its page scrolls under a finger.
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
  /** A finger is on the map: the page around it must not scroll. */
  onHold?: (held: boolean) => void;
}) {
  useTheme();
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
  const movable = !directionsOnly;
  const words = mapWords(props.locale);
  const [place, setPlace] = useState<Place | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationFailed, setLocationFailed] = useState(false);
  // Null until the client moves the map: it then fits the salons that were found.
  const [camera, setCamera] = useState<MapCamera | null>(null);
  const [shift, setShift] = useState<MapShift | null>(null);
  const layout = useMemo(() => {
    if (camera) return cameraLayout(points, width, height, camera);
    if (place && points.length) {
      const around = mapLayout(points, width, height, 32, undefined, place);
      if (around && around.zoom >= NEARBY_ZOOM) return around;
    }
    return mapLayout(points, width, height);
  }, [points, width, height, camera, place]);

  // A new search shows its own salons; another loaded page keeps the place the client chose.
  const previous = useRef(points);
  useEffect(() => {
    const before = previous.current;
    previous.current = points;
    if (before.some((old, i) => old.slug !== points[i]?.slug)) setCamera(null);
  }, [points]);

  // The dot appears by itself only when the client has already allowed the location.
  const { visible } = props;
  const located = place !== null;
  useEffect(() => {
    if (!movable || !visible || located) return;
    let active = true;
    void clientLocation(false).then((found) => {
      if (active && found) setPlace(found);
    });
    return () => {
      active = false;
    };
  }, [movable, visible, located]);
  const mounted = useRef(true);
  const { onHold } = props;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onHold?.(false);
    };
  }, [onHold]);
  const showMe = async () => {
    setLocating(true);
    setLocationFailed(false);
    const found = await clientLocation(true);
    if (!mounted.current) return;
    setLocating(false);
    if (!found) {
      setLocationFailed(true);
      return;
    }
    setPlace(found);
    setCamera(cameraAt(found, Math.max(PLACE_ZOOM, layout?.zoom ?? 0)));
  };

  const area = useRef<ComponentRef<typeof View>>(null);
  const middle = useRef({ x: 0, y: 0 });
  const gesture = useRef<{
    camera: MapCamera;
    from: NonNullable<ReturnType<typeof fingers>>;
    shift: MapShift | null;
  } | null>(null);
  const touchedAt = useRef<(NonNullable<ReturnType<typeof fingers>> & { time: number }) | null>(
    null,
  );
  const begin = (event: GestureResponderEvent, from: MapCamera) => {
    const now = fingers(event);
    gesture.current = now && { camera: from, from: now, shift: null };
  };
  const settle = () => {
    const current = gesture.current;
    gesture.current = null;
    setShift(null);
    if (!current?.shift) return current?.camera;
    const next = moveCamera(current.camera, current.shift);
    setCamera(next);
    return next;
  };
  const move = (event: GestureResponderEvent) => {
    const current = gesture.current;
    const now = fingers(event);
    if (!current || !now) return;
    if (now.count !== current.from.count) {
      const next = settle();
      if (next) begin(event, next);
      return;
    }
    const { from } = current;
    const scale = now.count === 2 ? now.gap / from.gap : 1;
    const { x, y } = middle.current;
    // The ground under the fingers stays under them.
    current.shift = {
      x: now.x - x - scale * (from.x - x),
      y: now.y - y - scale * (from.y - y),
      scale,
    };
    // Draw the next part of the map before its empty edge comes into view.
    if (
      scale === 1 &&
      Math.max(Math.abs(current.shift.x), Math.abs(current.shift.y)) > MAP_PAD / 2
    ) {
      const next = settle();
      if (next) begin(event, next);
      return;
    }
    setShift(current.shift);
  };
  const release = (event: GestureResponderEvent) => {
    const start = touchedAt.current;
    const { pageX, pageY } = event.nativeEvent;
    const tapped =
      layout &&
      start?.count === 1 &&
      gesture.current?.from.count === 1 &&
      Date.now() - start.time <= TAP_MS &&
      Math.hypot(pageX - start.x, pageY - start.y) <= TAP_MOVE;
    if (!tapped) {
      settle();
      return;
    }
    gesture.current = null;
    setShift(null);
    const x = start.x - middle.current.x + width / 2;
    const y = start.y - middle.current.y + height / 2;
    let nearest: { slug: string; distance: number } | null = null;
    for (const marker of layout.markers) {
      const distance = Math.hypot(marker.x - x, marker.y - y);
      if (distance <= TAP_REACH && (!nearest || distance < nearest.distance))
        nearest = { slug: marker.item.slug, distance };
    }
    if (nearest) setSelected(nearest.slug);
  };
  const dragHandlers = movable &&
    layout && {
      onTouchStart: () => {
        // The chosen salon's card opens under the map, where the keyboard would cover it.
        Keyboard.dismiss();
        onHold?.(true);
      },
      onTouchEnd: (event: GestureResponderEvent) => {
        if (!event.nativeEvent.touches.length) onHold?.(false);
      },
      onTouchCancel: () => onHold?.(false),
      onStartShouldSetResponderCapture: (event: GestureResponderEvent) => {
        const now = fingers(event);
        touchedAt.current = now && { ...now, time: Date.now() };
        area.current?.measureInWindow?.((x, y) => {
          middle.current = { x: x + width / 2, y: y + height / 2 };
        });
        return now?.count === 2;
      },
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponderCapture: (event: GestureResponderEvent) => {
        const now = fingers(event);
        const start = touchedAt.current;
        if (!now || !start) return false;
        return now.count === 2 || Math.hypot(now.x - start.x, now.y - start.y) > DRAG_START;
      },
      onResponderGrant: (event: GestureResponderEvent) => {
        begin(event, layout.camera);
        // A drag that began on a pin counts from where the finger first touched the map.
        const start = touchedAt.current;
        if (gesture.current && start?.count === gesture.current.from.count)
          gesture.current.from = start;
      },
      onResponderMove: move,
      onResponderRelease: release,
      onResponderTerminate: settle,
      onResponderTerminationRequest: () => false,
    };
  const dot = movable && place && layout ? pointOnMap(place, layout.camera, width, height) : null;
  const dotShown =
    dot &&
    dot.x > -MAP_PAD &&
    dot.y > -MAP_PAD &&
    dot.x < width + MAP_PAD &&
    dot.y < height + MAP_PAD;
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
  // The map picture is light; it is only dimmed in the dark themes.
  const dimmed = colors.dark && styles.dimmed;
  const tileImages = useMemo(
    () =>
      layout?.tiles.map((tile) => (
        <Image
          key={`${attempt}/${tile.key}`}
          accessible={false}
          source={{ uri: tile.url }}
          style={[styles.tile, { left: tile.x, top: tile.y }, dimmed]}
          onError={() =>
            setTiles((current) =>
              current.attempt !== attempt || current.failed.includes(tile.key)
                ? current
                : { ...current, failed: [...current.failed, tile.key] },
            )
          }
        />
      )),
    [attempt, layout, dimmed],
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
      <View>
        <View
          ref={area}
          role="region"
          aria-label={t.catalog.mapTitle}
          style={[styles.map, { minHeight: height }, movable && Platform.OS === 'web' && webDrag]}
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          {...dragHandlers}
        >
          <View
            testID="map-ground"
            style={[
              styles.ground,
              { width, height },
              shift && {
                transform: [
                  { translateX: shift.x },
                  { translateY: shift.y },
                  { scale: shift.scale },
                ],
              },
            ]}
          >
            {tileImages}
            {dotShown ? (
              <View
                testID="map-me"
                role="img"
                aria-label={words.here}
                pointerEvents="none"
                style={[styles.me, { left: dot.x - 11, top: dot.y - 11 }]}
              />
            ) : null}
            {markers}
          </View>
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
        {movable && layout ? (
          <View style={styles.controls} pointerEvents="box-none">
            {(
              [
                [words.zoomIn, '+', 1, layout.zoom >= MAX_ZOOM],
                [words.zoomOut, '−', -1, layout.zoom <= MIN_ZOOM],
              ] as const
            ).map(([label, sign, step, disabled]) => (
              <Pressable
                key={sign}
                accessibilityRole="button"
                accessibilityLabel={label}
                disabled={disabled}
                onPress={() => setCamera(zoomCamera(layout.camera, step))}
                style={[styles.control, disabled && { opacity: 0.5 }]}
              >
                <Text allowFontScaling={false} aria-hidden style={styles.sign}>
                  {sign}
                </Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={words.locate}
              accessibilityState={{ busy: locating }}
              disabled={locating}
              onPress={() => void showMe()}
              style={[styles.control, locating && { opacity: 0.5 }]}
            >
              <LocationArrow color={colors.ink} />
            </Pressable>
          </View>
        ) : null}
      </View>
      {locationFailed ? (
        <Text role="alert" style={styles.small}>
          {t.catalog.locationFailed}
        </Text>
      ) : null}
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

// A finger on the web map moves the map, not the page.
const webDrag = { touchAction: 'none', userSelect: 'none', cursor: 'grab' } as unknown as ViewStyle;

const styles = themedStyles(() => ({
  map: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: colors.soft,
    position: 'relative',
  },
  ground: { position: 'absolute', left: 0, top: 0 },
  controls: { position: 'absolute', right: 8, bottom: 8, gap: 8 },
  control: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sign: { color: colors.ink, fontSize: 22, lineHeight: 26, fontWeight: '600' },
  me: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.mapPlace,
    borderWidth: 4,
    borderColor: colors.white,
  },
  tile: { position: 'absolute', width: 256, height: 256 },
  dimmed: { opacity: 0.8 },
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
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinOn: { minWidth: 30, minHeight: 30, borderRadius: 15, backgroundColor: colors.mapPinOn },
  markerText: { color: colors.white, fontSize: 11, fontWeight: '700' },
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
}));
