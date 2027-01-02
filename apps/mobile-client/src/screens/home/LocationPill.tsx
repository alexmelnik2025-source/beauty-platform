import { useSingleTap } from '../profile/useSingleTap';
import { useLargeText } from '../useLargeText';
import { type ComponentRef, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import type { ClientApi, Locale } from '../../api';
import type { Dictionary } from '../../i18n';
import { colors, Pressable } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { errorText } from '../../errors';
import { matchingPlaces, recentPlaces } from './homePlaces';
import { savePlaces, savedPlaces } from './homePosition';
import { placeWords } from './placeWords';
import { LocationArrow } from './icons/LocationArrow';
import { themedStyles, useTheme } from '../../theme';

type Props = {
  api: ClientApi;
  locale: Locale;
  t: Dictionary;
  name: string;
  gps: string | null;
  manual: boolean;
  onSelect: (name: string | null) => void;
  onRefresh: () => void;
  onOpenChange: (open: boolean) => void;
};

export const LocationPill = memo(function LocationPill(props: Props) {
  useTheme();
  const { api, locale, t, name, gps, manual, onSelect, onOpenChange } = props;
  const large = useLargeText();
  const words = placeWords(locale);
  const anchor = useRef<ComponentRef<typeof View>>(null);
  const { height } = useWindowDimensions();
  const pickerOpen = useRef(false);
  const measurement = useRef(0);
  useLayoutEffect(
    () => () => {
      measurement.current++;
    },
    [],
  );
  const scrollY = useRef(0);
  const [top, setTop] = useState<number>();
  const [recent, setRecent] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (gps) setMessage((current) => (current === t.catalog.locationFailed ? '' : current));
  }, [gps, t.catalog.locationFailed]);
  const term = query.trim();
  const open = top !== undefined;
  const settingsRequest = useRef(0);
  useLayoutEffect(() => {
    return () => {
      settingsRequest.current++;
    };
  }, [open, term, gps, t.catalog.locationFailed]);
  useEffect(() => {
    void savedPlaces().then(setRecent);
  }, []);
  useEffect(() => {
    if (!term || !open) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void withNetworkTimeout(
        api.directory({ q: term, pageSize: 50 }, { locale, signal: controller.signal }),
      )
        .then((response) => {
          if (controller.signal.aborted) return;
          const items = Array.isArray(response?.items) ? response.items : [];
          const places = items
            .filter((item) => typeof item?.city === 'string')
            .map(({ city, addressLine }) => ({
              city,
              addressLine: typeof addressLine === 'string' ? addressLine : '',
            }));
          const options = matchingPlaces(places, term);
          setMatches(options);
          if (!options.length) setMessage(t.catalog.noMatch);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          controller.abort();
          setMessage(errorText(err, t));
        });
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, locale, t, term, open]);

  function close() {
    pickerOpen.current = false;
    scrollY.current = 0;
    setTop(undefined);
    onOpenChange(false);
    setQuery('');
    setMatches([]);
    setMessage('');
  }
  function choose(place: string | null) {
    if (!pickerOpen.current) return;
    if (place) {
      const next = recentPlaces(recent, place);
      setRecent(next);
      void savePlaces(next);
    }
    onSelect(place);
    close();
  }
  const requestLocation = useSingleTap(() => {
    if (Platform.OS === 'web') {
      setMessage(t.catalog.locationFailed);
      props.onRefresh();
    } else {
      const request = ++settingsRequest.current;
      void Linking.openSettings().catch(() => {
        if (request === settingsRequest.current) setMessage(t.catalog.locationFailed);
      });
    }
  });
  const swipe = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) =>
      scrollY.current <= 0 && g.dy > 10 && g.dy > Math.abs(g.dx),
    onPanResponderRelease: (_, g) => {
      if (g.dy > 40) close();
    },
  });
  return (
    <>
      <View style={styles.row}>
        <Pressable
          ref={anchor}
          hitSlop={4}
          role="button"
          accessibilityLabel={`${words.location}: ${name}, ${words.change}`}
          accessibilityState={{ expanded: open }}
          style={[styles.target, large && { maxWidth: '100%' }]}
          onPress={() => {
            const request = ++measurement.current;
            anchor.current?.measureInWindow((_, y, __, h) => {
              if (request !== measurement.current || pickerOpen.current) return;
              pickerOpen.current = true;
              setTop(y + h);
              onOpenChange(true);
            });
          }}
        >
          <View style={[styles.pill, open && styles.active]}>
            <LocationArrow color={open ? colors.onAccent : colors.ink} />
            <Text style={[styles.title, open && styles.white]}>{name}</Text>
            <Text aria-hidden style={[styles.caret, open && styles.white]}>
              ▾
            </Text>
          </View>
        </Pressable>
      </View>
      {open && (
        <Modal
          transparent
          visible
          onRequestClose={close}
          statusBarTranslucent
          aria-label={words.search}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.overlay}
          >
            <Pressable
              role="button"
              accessibilityLabel={words.close}
              style={StyleSheet.absoluteFill}
              onPress={close}
            />
            <View
              accessibilityViewIsModal
              onAccessibilityEscape={close}
              style={[
                styles.panel,
                { marginTop: Math.max(12, Math.min(top, height - (large ? 420 : 250))) },
              ]}
              {...swipe.panHandlers}
            >
              <View style={styles.arrow} />
              <ScrollView
                keyboardShouldPersistTaps="handled"
                bounces={false}
                scrollEventThrottle={16}
                onScroll={(event) => {
                  scrollY.current = event.nativeEvent.contentOffset.y;
                }}
              >
                <Pressable
                  role="button"
                  accessibilityState={{ selected: !!gps && !manual }}
                  onPress={gps ? () => choose(null) : requestLocation}
                  style={[styles.near, large && { flexDirection: 'column' }]}
                >
                  <Text style={{ color: colors.plain }} aria-hidden>
                    ➤
                  </Text>
                  <View style={large ? { width: '100%' } : styles.flex}>
                    <Text style={styles.text}>{words.near}</Text>
                    {!!gps && <Text style={styles.hint}>{gps} · GPS</Text>}
                  </View>
                  {!!gps && !manual && (
                    <Text style={{ color: colors.plain }} aria-hidden>
                      ✓
                    </Text>
                  )}
                </Pressable>
                {large && <Text style={styles.hint}>{words.search}</Text>}
                <TextInput
                  accessibilityLabel={words.search}
                  placeholder={large ? undefined : words.search}
                  placeholderTextColor={colors.muted}
                  maxLength={100}
                  style={[styles.search, large && { width: '100%' }]}
                  value={query}
                  onChangeText={(value) => {
                    if (value.trim() !== term) {
                      setMatches([]);
                      setMessage('');
                    }
                    setQuery(value);
                  }}
                />
                {!!message && (
                  <Text accessibilityLiveRegion="polite" style={styles.hint}>
                    {message}
                  </Text>
                )}
                {!term && recent.length > 0 && <Text style={styles.recent}>{words.recent}</Text>}
                {(term ? matches : recent).map((place) => (
                  <Pressable
                    role="button"
                    accessibilityLabel={place}
                    key={place}
                    style={styles.option}
                    onPress={() => choose(place)}
                  >
                    {!term && (
                      <Text style={{ color: colors.plain }} aria-hidden>
                        ◷
                      </Text>
                    )}
                    <Text style={styles.text}>{place}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
    </>
  );
});

const styles = themedStyles(() => ({
  row: { flexDirection: 'row' },
  target: { flexShrink: 1, justifyContent: 'center' },
  pill: {
    minHeight: 26,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  active: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  white: { color: colors.onAccent },
  caret: { fontSize: 11, color: colors.ink },
  title: { fontSize: 13, fontWeight: '600', flexShrink: 1, color: colors.ink },
  overlay: {
    flex: 1,
    backgroundColor: colors.locationSurface,
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  panel: {
    flexShrink: 1,
    maxWidth: 350,
    padding: 12,
    borderRadius: 22,
    backgroundColor: colors.card,
    boxShadow: '0px 10px 32px rgba(0,0,0,0.18)',
  },
  arrow: {
    position: 'absolute',
    top: -6,
    left: 38,
    width: 14,
    height: 14,
    transform: [{ rotate: '45deg' }],
    backgroundColor: colors.card,
  },
  flex: { flex: 1 },
  near: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    backgroundColor: colors.background,
    borderRadius: 14,
  },
  text: { fontSize: 15, color: colors.ink, flexShrink: 1 },
  hint: { fontSize: 13, color: colors.muted },
  search: {
    minHeight: 44,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.field,
    padding: 9,
    fontSize: 14,
    color: colors.ink,
    marginVertical: 8,
  },
  recent: {
    fontSize: 12,
    textTransform: 'uppercase',
    color: colors.muted,
    fontWeight: '600',
    marginHorizontal: 8,
  },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8 },
}));
