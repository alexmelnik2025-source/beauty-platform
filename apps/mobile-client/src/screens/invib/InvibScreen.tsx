import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import type { ClientApi, InvibStyle } from '../../api';
import { clientLocation } from '../../clientLocation';
import { errorText } from '../../errors';
import type { Dictionary } from '../../i18n';
import type { Place } from '../../location';
import { radiusChoices, radiusText, type Reading } from '../../offers';
import { themedStyles, useBranded } from '../../theme';
import { Button, Chip, colors, ErrorText, LoadingCards, Pressable } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { placeWords } from '../home/placeWords';
import { ViewTabs, type ResultView } from '../search/ViewTabs';
import { invibWords } from './invibWords';
import { masonry, near } from './masonry';
import { useFeed } from './useFeed';
import { WhereSheet, type Where } from './WhereSheet';
import { WorkPhoto } from './WorkPhoto';

const GAP = 8;
const TYPING_MS = 250;

/**
 * N24: InVib — photos of works, without names and prices. A screen of its own: the search shows
 * it as one of its tabs (`onView`), and a menu may open it as well.
 */
export function InvibScreen(props: {
  api: ClientApi;
  t: Dictionary;
  reading: Reading;
  /** Where the client is, when it is already known; it is never asked for without a tap. */
  place?: Place | null;
  onBack: () => void;
  onOpen: (id: string, place: Place | null) => void;
  onView?: (view: ResultView) => void;
}) {
  const { api, t, reading } = props;
  const { locale } = reading;
  const styles = useBranded(sheet);
  const words = invibWords[locale];
  const [text, setText] = useState('');
  const [style, setStyle] = useState<InvibStyle | null>(null);
  const [hints, setHints] = useState<{ for: string; styles: InvibStyle[] } | null>(null);
  const [place, setPlace] = useState<Place | null>(props.place ?? null);
  const [where, setWhere] = useState<Where>(() =>
    props.place ? { radiusKm: radiusChoices(reading.timeZone)[1]! } : null,
  );
  const [choosing, setChoosing] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationFailed, setLocationFailed] = useState(false);
  const attempt = useRef(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offset = useRef(0);
  const [screen, setScreen] = useState({ width: 0, height: 0 });
  const [gridTop, setGridTop] = useState(0);
  const [from, setFrom] = useState(0);

  const typed = text.trim();
  const searching = typed !== '' && typed !== style?.name;
  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void withNetworkTimeout(api.invibStyles(typed, locale, controller.signal))
        .then(({ styles: found }) => {
          if (!controller.signal.aborted) setHints({ for: typed, styles: found });
        })
        .catch(() => undefined);
    }, TYPING_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, locale, typed, searching]);
  const shownHints = searching && hints?.for === typed ? hints.styles : null;

  const feed = useFeed(api, {
    ...(style && { style: style.key }),
    ...(where && 'city' in where && where),
    ...(where && 'radiusKm' in where && place && { ...where, ...place }),
  });
  const { items } = feed;
  const grid = useMemo(() => masonry(items, screen.width, GAP), [items, screen.width]);
  const visible = screen.height ? near(grid.placed, from - gridTop, screen.height) : [];

  const toTop = () => {
    offset.current = 0;
    setFrom(0);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const choose = (next: InvibStyle | null) => {
    setStyle(next);
    setText(next?.name ?? '');
    toTop();
  };
  const chooseWhere = (next: Where) => {
    attempt.current++;
    setLocating(false);
    setLocationFailed(false);
    setWhere(next);
    setChoosing(false);
    toTop();
  };
  const chooseRadius = async (radiusKm: number) => {
    if (place) return chooseWhere({ radiusKm });
    const mine = ++attempt.current;
    setLocating(true);
    setLocationFailed(false);
    const found = await clientLocation(true);
    if (attempt.current !== mine) return;
    setLocating(false);
    if (!found) return setLocationFailed(true);
    setPlace({ latitude: found.latitude, longitude: found.longitude });
    chooseWhere({ radiusKm });
  };
  const scrolled = (y: number) => {
    offset.current = y;
    // Redrawn once in half a screen: nearer photos are already there.
    const step = Math.max(1, screen.height / 2);
    const next = Math.floor(y / step) * step;
    if (next !== from) setFrom(next);
    if (y + 2.5 * screen.height > gridTop + grid.height) feed.loadMore();
  };
  // A short page does not fill the screen: there would be nothing to scroll.
  const { loadMore } = feed;
  const short = screen.height > 0 && gridTop + grid.height < from + 1.5 * screen.height;
  const ready = !feed.busy && feed.more;
  const more = useRef(loadMore);
  more.current = loadMore;
  useEffect(() => {
    if (short && ready) more.current();
  }, [short, ready]);

  const whereText = !where
    ? placeWords(locale).location
    : 'city' in where
      ? where.city
      : radiusText(where.radiusKm, reading);
  const photoName = (index: number) => `${style?.name ?? 'InVib'} ${index + 1}`;
  return (
    <>
      <ScrollView
        ref={scroll}
        style={styles.fill}
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={64}
        onScroll={({ nativeEvent }) => {
          // Hidden under another screen, the web forgets how far the list was.
          if (nativeEvent.layoutMeasurement.height > 0) scrolled(nativeEvent.contentOffset.y);
        }}
        onLayout={({ nativeEvent: { layout } }) => {
          if (layout.width <= 0 || layout.height <= 0) return;
          setScreen({ width: layout.width - 2 * SIDE, height: layout.height });
          if (offset.current) scroll.current?.scrollTo({ y: offset.current, animated: false });
        }}
      >
        <View style={styles.top}>
          <Button kind="link" label={t.salon.back} onPress={props.onBack} />
        </View>
        <View>
          <TextInput
            accessibilityLabel={words.search}
            placeholder={words.search}
            placeholderTextColor={colors.placeholder}
            value={text}
            maxLength={60}
            autoCorrect={false}
            inputMode="search"
            returnKeyType="search"
            onChangeText={(next) => {
              setText(next);
              if (!next.trim() && style) choose(null);
            }}
            onSubmitEditing={() => {
              if (shownHints?.[0]) choose(shownHints[0]);
            }}
            style={styles.input}
          />
          {text !== '' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${t.catalog.clearLanguages}: ${words.search}`}
              onPress={() => choose(null)}
              style={styles.clear}
            >
              <Text aria-hidden style={styles.clearSign}>
                ×
              </Text>
            </Pressable>
          ) : null}
        </View>
        {shownHints ? (
          <View>
            {shownHints.slice(0, 8).map((hint) => (
              <Pressable
                key={hint.key}
                accessibilityRole="button"
                accessibilityLabel={hint.name}
                onPress={() => choose(hint)}
                style={styles.hint}
              >
                <Text style={styles.hintText}>{hint.name}</Text>
                <Text aria-hidden style={styles.arrow}>
                  ›
                </Text>
              </Pressable>
            ))}
            {shownHints.length ? null : (
              <Text role="status" aria-live="polite" style={styles.text}>
                {t.catalog.noMatch}
              </Text>
            )}
          </View>
        ) : null}
        {props.onView ? <ViewTabs t={t} view="invib" onView={props.onView} /> : null}
        <View style={styles.chips}>
          <Chip
            label={`${whereText} ▾`}
            a11yLabel={`${placeWords(locale).location}: ${where ? whereText : reading.words.any}`}
            pressed={where !== null}
            expanded={choosing}
            onPress={() => setChoosing(true)}
          />
        </View>
        <View
          style={{ height: grid.height }}
          onLayout={({ nativeEvent: { layout } }) => setGridTop(layout.y)}
        >
          {visible.map(({ item, index, left, top, height }) => (
            <WorkPhoto
              key={item.id}
              url={item.smallUrl}
              label={photoName(index)}
              onPress={() => props.onOpen(item.id, place)}
              style={{ position: 'absolute', left, top, width: grid.column, height }}
            />
          ))}
        </View>
        {feed.busy ? <LoadingCards label={t.loading} /> : null}
        {feed.error !== undefined ? (
          <>
            <ErrorText>{errorText(feed.error, t)}</ErrorText>
            <Button kind="secondary" label={t.retry} onPress={feed.retry} />
          </>
        ) : null}
        {!feed.busy && feed.error === undefined && !items.length && !feed.more ? (
          <>
            <Text role="status" aria-live="polite" style={styles.text}>
              {words.empty}
            </Text>
            {style || where ? (
              <Button
                kind="secondary"
                label={words.showAll}
                onPress={() => {
                  choose(null);
                  chooseWhere(null);
                }}
              />
            ) : null}
          </>
        ) : null}
      </ScrollView>
      {choosing ? (
        <WhereSheet
          api={api}
          t={t}
          reading={reading}
          where={where}
          locating={locating}
          failed={locationFailed}
          onRadius={(km) => void chooseRadius(km)}
          onWhere={chooseWhere}
          onClose={() => {
            attempt.current++;
            setLocating(false);
            setLocationFailed(false);
            setChoosing(false);
          }}
        />
      ) : null}
    </>
  );
}

const SIDE = 20;
const sheet = themedStyles(() => ({
  fill: { flex: 1 },
  screen: { padding: SIDE, gap: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
  input: {
    minHeight: 48,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    paddingLeft: 16,
    paddingRight: 48,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  clear: {
    position: 'absolute',
    right: 2,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearSign: { color: colors.muted, fontSize: 22, lineHeight: 26 },
  hint: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  hintText: { flex: 1, fontSize: 16, color: colors.ink },
  arrow: { fontSize: 20, color: colors.muted },
  text: { fontSize: 15, lineHeight: 21, color: colors.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
}));
