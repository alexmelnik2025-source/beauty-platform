import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { errorText } from '../../errors';
import { formatPrice, ratingText } from '../../format';
import type { Dictionary } from '../../i18n';
import {
  boundsOf,
  cameraAt,
  cameraLayout,
  fitCamera,
  MAP_PAD,
  MAX_ZOOM,
  MIN_ZOOM,
  placePills,
  pointOnMap,
  zoomCamera,
  type MapBounds,
  type MapCamera,
} from '../../map';
import { useMapDrag, webDrag } from '../../mapDrag';
import { mapWords } from '../../mapWords';
import type { Place } from '../../location';
import { lower, offerKey, timeLabel, type Offer, type OfferTime, type Reading } from '../../offers';
import { themedStyles, useTheme } from '../../theme';
import { Button, Chip, colors, Pressable } from '../../ui';
import { LocationArrow } from '../home/icons/LocationArrow';
import { useLargeText } from '../useLargeText';
import { OfferCard } from './OfferCard';
import type { useOffers } from './useOffers';

/** What stands on the pins; each salon shows its first specialist in this order. */
export type PinValue = 'soonest' | 'price' | 'rating';
const PLACE_ZOOM = 14;
const PILL_HEIGHT = 44;

type Pin = { latitude: number; longitude: number; offer: Offer };

/**
 * The results on a map of the whole screen: one pill for a salon with the nearest time, the price
 * of the service or the stars. Moving the map offers a search of what is then seen.
 */
export function OfferMap(props: {
  t: Dictionary;
  reading: Reading;
  /** One offer of each salon, in the order of what stands on the pins. */
  offers: ReturnType<typeof useOffers>;
  /** The day that was asked for. */
  date?: string;
  value: PinValue;
  onValue: (value: PinValue) => void;
  place: Place | null;
  onPlace: () => Promise<Place | null>;
  skills?: readonly string[];
  /** The field with its chips, and "Lista". */
  header: ReactNode;
  list: ReactNode;
  onArea: (bounds: MapBounds) => void;
  onTime: (offer: Offer, time: OfferTime) => void;
  onSalon: (offer: Offer) => void;
}) {
  useTheme();
  const large = useLargeText();
  const { fontScale } = useWindowDimensions();
  const { t, reading, offers, date, value, place } = props;
  const { words, locale } = reading;
  const labels = mapWords(locale);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [headerHeight, setHeaderHeight] = useState(0);
  const [cardHeight, setCardHeight] = useState(0);
  const { width, height } = size;
  // A pill may not hide under the chips or under the card of the chosen specialist.
  const covered = useMemo(
    () => ({ top: headerHeight, bottom: Math.max(56, cardHeight) }),
    [headerHeight, cardHeight],
  );
  const pins = useMemo<Pin[]>(
    () =>
      offers.items.map((offer) => ({
        latitude: offer.salon.latitude as number,
        longitude: offer.salon.longitude as number,
        offer,
      })),
    [offers.items],
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [camera, setCamera] = useState<MapCamera | null>(null);
  const [moved, setMoved] = useState(false);
  // "Search in this area" keeps the view it was asked for; any other search finds its own.
  const keep = useRef(false);
  const { answer } = offers;
  const first = pins[0] ? offerKey(pins[0].offer) : null;
  useEffect(() => {
    if (!answer) return;
    setSelected(first);
    if (first && !keep.current) setCamera(null);
    keep.current = false;
    setMoved(false);
  }, [answer, first]);

  // The view stays where it was while the card under it changes its height.
  const fitted = useRef<{ pins: Pin[]; width: number; height: number; camera: MapCamera } | null>(
    null,
  );
  const view = useMemo(() => {
    if (camera || !width || !height || !headerHeight) return camera;
    const old = fitted.current;
    if (old?.pins === pins && old.width === width && old.height === height) return old.camera;
    const next = fitCamera(pins, width, height, covered, place);
    if (next && cardHeight) fitted.current = { pins, width, height, camera: next };
    // While a search runs, or when it found nobody, the map stays where it is.
    return next ?? old?.camera ?? (place ? cameraAt(place, PLACE_ZOOM) : null);
  }, [camera, pins, width, height, headerHeight, cardHeight, covered, place]);

  const scale = large ? 2 : Math.min(2, Math.max(1, fontScale));
  const pinText = (offer: Offer) => {
    const zoned = { ...reading, timeZone: offer.salon.timezone };
    if (value === 'price' && offer.matchedBy === 'service')
      return formatPrice(offer.service.priceGrosze, offer.salon.currency, locale);
    if (value === 'rating') return ratingText(offer, '★ {rating}', locale) ?? '★ –';
    return offer.times[0] ? timeLabel(offer.times[0], date, zoned) : '–';
  };
  const chosen = pins.find((pin) => offerKey(pin.offer) === selected);
  const longest = Math.max(4, ...pins.map((pin) => pinText(pin.offer).length));
  const pill = {
    width: Math.min(Math.max(66, longest * 9 * scale + 28), Math.max(66, width - 24)),
    height: PILL_HEIGHT * (scale > 1.3 ? 1.4 : 1),
  };
  const { placed, hidden } = view
    ? placePills(pins, view, width, height, pill, chosen)
    : { placed: [], hidden: 0 };
  const layout = view ? cameraLayout([], width, height, view) : null;

  const look = (next: MapCamera) => {
    setCamera(next);
    setMoved(true);
  };
  const { area, shift, handlers } = useMapDrag({
    camera: view ?? undefined,
    width,
    height,
    onCamera: (next) => {
      look(next);
      setSelected(null);
      setCardHeight(0);
    },
    onTap: (x, y) => {
      const hit = placed.find(
        (marker) =>
          Math.abs(marker.x - x) <= pill.width / 2 && Math.abs(marker.y - y) <= pill.height / 2,
      );
      if (hit) setSelected(offerKey(hit.item.offer));
    },
  });

  const [failed, setFailed] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const offline = layout?.tiles.some((tile) => failed.includes(tile.key));
  const dot = place && view ? pointOnMap(place, view, width, height) : null;
  const [locating, setLocating] = useState(false);
  const [lost, setLost] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const showMe = async () => {
    setLocating(true);
    setLost(false);
    const found = await props.onPlace();
    if (!mounted.current) return;
    setLocating(false);
    if (found) look(cameraAt(found, Math.max(PLACE_ZOOM, view?.zoom ?? 0)));
    else setLost(true);
  };
  const searchHere = () => {
    if (!view) return;
    keep.current = true;
    setMoved(false);
    props.onArea(boundsOf(view, width, height, { top: headerHeight, bottom: 56 }));
  };
  const empty = offers.answer && !offers.items.length;
  const message = offers.error
    ? errorText(offers.error, t)
    : empty
      ? offers.answer?.totalIsComplete
        ? words.nobody
        : words.notAll
      : lost
        ? t.catalog.locationFailed
        : offline
          ? words.mapFailed
          : '';
  const values: [PinValue, string][] = [
    ['soonest', words.term],
    // The price is of the service that was looked for; without one there is nothing to compare.
    ...(offers.answer?.searchedFor === 'service' || value === 'price'
      ? [['price', words.price] as [PinValue, string]]
      : []),
    ['rating', words.rating],
  ];

  return (
    <View
      style={styles.screen}
      onLayout={(e) => {
        const { width: w, height: h } = e.nativeEvent.layout;
        if (w > 0 && h > 0 && (w !== width || h !== height)) setSize({ width: w, height: h });
      }}
    >
      <View
        ref={area}
        role="region"
        aria-label={t.catalog.mapTitle}
        style={[styles.map, Platform.OS === 'web' && webDrag]}
        {...handlers}
      >
        <View
          testID="map-ground"
          style={[
            styles.ground,
            { width, height },
            shift && {
              transform: [{ translateX: shift.x }, { translateY: shift.y }, { scale: shift.scale }],
            },
          ]}
        >
          {layout?.tiles.map((tile) => (
            <Image
              key={`${attempt}/${tile.key}`}
              accessible={false}
              source={{ uri: tile.url }}
              style={[styles.tile, { left: tile.x, top: tile.y }]}
              onError={() =>
                setFailed((keys) => (keys.includes(tile.key) ? keys : [...keys, tile.key]))
              }
            />
          ))}
          {dot &&
          dot.x > -MAP_PAD &&
          dot.y > -MAP_PAD &&
          dot.x < width + MAP_PAD &&
          dot.y < height + MAP_PAD ? (
            <View
              testID="map-me"
              role="img"
              aria-label={labels.here}
              pointerEvents="none"
              style={[styles.me, { left: dot.x - 11, top: dot.y - 11 }]}
            />
          ) : null}
          {placed.map(({ item, x, y }) => {
            const key = offerKey(item.offer);
            const on = key === selected;
            const text = pinText(item.offer);
            return (
              <Pressable
                key={key}
                testID="map-pill"
                accessibilityRole="button"
                accessibilityLabel={`${item.offer.salon.name}, ${item.offer.specialistName}, ${text}`}
                accessibilityState={{ selected: on }}
                aria-pressed={on}
                onPress={() => setSelected(key)}
                style={[
                  styles.marker,
                  { ...pill, left: x - pill.width / 2, top: y - pill.height / 2 },
                ]}
              >
                <View style={[styles.pill, on && styles.pillOn]}>
                  <Text numberOfLines={1} style={[styles.pillText, on && styles.onPill]}>
                    {text}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View
        style={[styles.header, { maxHeight: height ? height * 0.6 : undefined }]}
        pointerEvents="box-none"
        onLayout={(e) => setHeaderHeight(Math.round(e.nativeEvent.layout.height))}
      >
        {props.header}
        <View style={styles.values} pointerEvents="box-none">
          <View style={styles.valueChips} role="group" aria-label={t.catalog.mapTitle}>
            {values.map(([key, label]) => (
              <Chip
                key={key}
                tight
                label={label}
                pressed={value === key}
                onPress={() => props.onValue(key)}
              />
            ))}
          </View>
          {props.list}
        </View>
        {moved ? (
          <Pressable
            accessibilityRole="button"
            onPress={searchHere}
            style={({ pressed }) => [styles.area, pressed && { opacity: 0.8 }]}
          >
            <Text style={styles.areaText}>{words.searchArea}</Text>
          </Pressable>
        ) : null}
        {offers.busy ? (
          <ActivityIndicator
            accessibilityLabel={t.loading}
            color={colors.mapPinOn}
            style={{ alignSelf: 'center' }}
          />
        ) : null}
      </View>
      <View style={styles.bottom} pointerEvents="box-none">
        <View style={styles.tools} pointerEvents="box-none">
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
          <View style={styles.controls}>
            {view
              ? (
                  [
                    [labels.zoomIn, '+', 1, view.zoom >= MAX_ZOOM],
                    [labels.zoomOut, '−', -1, view.zoom <= MIN_ZOOM],
                  ] as const
                ).map(([label, sign, step, disabled]) => (
                  <Pressable
                    key={sign}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    disabled={disabled}
                    onPress={() => look(zoomCamera(view, step))}
                    style={[styles.control, disabled && { opacity: 0.5 }]}
                  >
                    <Text allowFontScaling={false} aria-hidden style={styles.sign}>
                      {sign}
                    </Text>
                  </Pressable>
                ))
              : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labels.locate}
              accessibilityState={{ busy: locating }}
              disabled={locating}
              onPress={() => void showMe()}
              style={[styles.control, locating && { opacity: 0.5 }]}
            >
              <LocationArrow color={colors.ink} />
            </Pressable>
          </View>
        </View>
        {message ? (
          <View style={styles.message}>
            <Text role={empty ? 'status' : 'alert'} style={styles.messageText}>
              {message}
            </Text>
            {offers.error || offline ? (
              <Button
                kind="secondary"
                label={t.retry}
                onPress={() => {
                  if (offers.error) offers.retry();
                  setFailed([]);
                  setAttempt((n) => n + 1);
                }}
              />
            ) : null}
          </View>
        ) : null}
        {hidden > 0 && view ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`+${hidden}, ${lower(labels.zoomIn)}`}
            onPress={() => look(zoomCamera(view, 1))}
            style={styles.hidden}
          >
            <Text style={styles.pillText}>+{hidden}</Text>
          </Pressable>
        ) : null}
        {chosen ? (
          <ScrollView
            style={{ maxHeight: height * 0.55, flexGrow: 0 }}
            contentContainerStyle={styles.cardScroll}
            onLayout={(e) => setCardHeight(Math.round(e.nativeEvent.layout.height))}
          >
            <OfferCard
              offer={chosen.offer}
              t={t}
              reading={reading}
              today={reading.today}
              skills={props.skills}
              date={date}
              onTime={props.onTime}
              onSalon={props.onSalon}
            />
          </ScrollView>
        ) : null}
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, overflow: 'hidden', backgroundColor: colors.soft },
  map: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, overflow: 'hidden' },
  ground: { position: 'absolute', left: 0, top: 0 },
  tile: { position: 'absolute', width: 256, height: 256, ...(colors.dark && { opacity: 0.8 }) },
  me: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.mapPlace,
    borderWidth: 4,
    borderColor: colors.white,
  },
  marker: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  pill: {
    minWidth: 60,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderRadius: 20,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  pillOn: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  pillText: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  onPill: { color: colors.onAccent },
  header: { position: 'absolute', left: 0, top: 0, right: 0, padding: 16, gap: 10 },
  values: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  valueChips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  area: {
    alignSelf: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 22,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.accentEdge,
  },
  areaText: { color: colors.onAccent, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 12, gap: 8 },
  tools: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  controls: { gap: 8 },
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
  credit: {
    justifyContent: 'center',
    backgroundColor: colors.card,
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  creditText: { fontSize: 10, color: colors.muted },
  message: {
    gap: 8,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  messageText: { color: colors.ink, fontSize: 15 },
  hidden: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 22,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  cardScroll: { flexGrow: 0 },
}));
