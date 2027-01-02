import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from 'react-native';
import type { Locale } from '../api';
import { addDays, dayTitle } from '../day';
import { Pressable, colors } from '../ui';
import { weekStripId } from '../usePagerDrag';
import { weekStart } from '../week';
import { themedStyles } from '../theme';

/**
 * Weeks on each side of the first one. The native scroll view gets their full width at once, so
 * nothing has to be recentred between two quick swipes. Only the weeks near the finger exist.
 */
export const WEEKS = 260;
const NEAR = 2;
/** Seven days, each wide enough for a finger. */
const MIN_WIDTH = 7 * 44;
const IDLE_MS = 120;
const web = Platform.OS === 'web';

export const weeksBetween = (from: string, to: string) =>
  Math.round((Date.parse(weekStart(to)) - Date.parse(weekStart(from))) / (7 * 86_400_000));

/** The page where the scroll view came to rest, or null while it is still between two pages. */
export function settledPage(x: number, width: number) {
  const page = x / width;
  return width > 0 && Math.abs(page - Math.round(page)) < 0.02 ? Math.round(page) : null;
}

export function WeekStrip(props: {
  date: string;
  today: string;
  locale: Locale;
  weekday: (day: string) => string;
  onDate: (date: string) => void;
  onOpen: () => void;
}) {
  const { date, today, locale, onDate } = props;
  const screen = useWindowDimensions().width;
  // The day screen has a padding of 12 on both sides. The layout corrects any other width.
  // The first frame already has the width that the layout will report.
  const [width, setWidth] = useState(Math.max(screen - 24, MIN_WIDTH));
  const [base, setBase] = useState(date);
  let index = WEEKS + weeksBetween(base, date);
  if (index <= 0 || index >= 2 * WEEKS) {
    // The month picker went years away.
    setBase(date);
    index = WEEKS;
  }
  const [passing, setPassing] = useState({ index, page: index });
  // Browsers get the neighbours at touch-down, before the first move.
  const [engaged, setEngaged] = useState(!web);
  const [initialOffset] = useState({ x: index * width, y: 0 });
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const x = useRef(NaN);
  const touched = useRef(false);
  const held = useRef(false);
  const committed = useRef(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const target = index * width;
  function place() {
    clearTimeout(timer.current);
    touched.current = false;
    // A calendar jump or resize ends the drag. Do not reuse its page when revisiting a week.
    if (passing.index === index && passing.page !== index) setPassing({ index, page: index });
    x.current = target;
    scroll.current?.scrollTo({ x: target, y: 0, animated: false });
  }
  useLayoutEffect(() => {
    // After a swipe the week is already in place, and the next swipe may have begun.
    if (committed.current !== target) place();
    committed.current = -1;
  }, [target, date]);
  useEffect(() => () => clearTimeout(timer.current), []);

  function track(next: number) {
    x.current = next;
    const page = Math.round(next / width);
    if (touched.current && (passing.index !== index || passing.page !== page))
      setPassing({ index, page });
  }
  /** Browsers report a scroll too rarely to tell a pause from the end, so read the position. */
  function moved() {
    const node = web && (scroll.current?.getScrollableNode() as unknown as HTMLElement | null);
    if (!node || node.scrollLeft === x.current) return false;
    track(node.scrollLeft);
    return true;
  }
  /** A finger that lands before the last swipe has finished must not take that swipe back. */
  function finish() {
    const before = x.current;
    if (!moved()) return;
    const page = x.current / width;
    const next = (x.current > before ? Math.ceil(page) : Math.floor(page)) * width;
    track(next);
    scroll.current?.scrollTo({ x: next, y: 0, animated: false });
  }
  function settle() {
    clearTimeout(timer.current);
    if (held.current) return;
    if (moved()) return wait();
    const page = settledPage(x.current, width);
    if (page === null) {
      // A touch can stop the native strip between two weeks. Browsers snap by themselves.
      if (!web)
        scroll.current?.scrollTo({ x: Math.round(x.current / width) * width, animated: true });
      return;
    }
    if (web) setEngaged(false);
    if (page === index || !touched.current || committed.current === page * width) return;
    committed.current = page * width;
    onDate(addDays(date, 7 * (page - index)));
  }
  function wait() {
    clearTimeout(timer.current);
    timer.current = setTimeout(settle, IDLE_MS);
  }
  function hold() {
    clearTimeout(timer.current);
    touched.current = true;
    held.current = true;
  }
  function release() {
    held.current = false;
    moved();
    wait();
  }
  function onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
    track(nativeEvent.contentOffset.x);
    wait();
  }

  const near = passing.index === index ? passing.page : index;
  const first = engaged ? Math.max(0, near - NEAR) : index;
  const last = engaged ? Math.min(2 * WEEKS, near + NEAR) : index;
  const pages = Array.from({ length: Math.max(1, last - first + 1) }, (_, i) => first + i);
  return (
    <View
      style={s.strip}
      collapsable={false}
      nativeID={weekStripId}
      testID={'week-' + date}
      onLayout={({ nativeEvent }) => {
        // A hidden tab has no width.
        if (nativeEvent.layout.width > 0) setWidth(nativeEvent.layout.width);
      }}
    >
      <ScrollView
        ref={scroll}
        testID="week-pages"
        horizontal
        pagingEnabled={!web}
        nestedScrollEnabled
        scrollsToTop={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        contentOffset={initialOffset}
        contentContainerStyle={{ width: (2 * WEEKS + 1) * width }}
        style={web && snap}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onContentSizeChange={() => {
          // The first position is lost if it was set before the content got its width.
          if (!touched.current) place();
        }}
        onScrollBeginDrag={hold}
        onScrollEndDrag={release}
        onMomentumScrollEnd={({ nativeEvent }) => {
          // Also the end of a scroll by a screen reader, which has no drag.
          touched.current = true;
          x.current = nativeEvent.contentOffset.x;
          settle();
        }}
        {...(web && {
          onTouchStart: () => {
            if (!held.current) finish();
            hold();
            setEngaged(true);
          },
          onTouchEnd: release,
          onTouchCancel: release,
          onWheel: () => {
            touched.current = true;
            setEngaged(true);
            wait();
          },
        })}
      >
        <View style={{ width: first * width }} />
        {pages.map((page) => {
          const monday = addDays(weekStart(date), 7 * (page - index));
          const current = page === index;
          return (
            <View key={monday} aria-hidden={!current} style={[s.week, { width }, web && snapPage]}>
              {Array.from({ length: 7 }, (_, i) => {
                const day = addDays(monday, i);
                // The same weekday stays selected, so its circle follows the finger.
                const selected = day === addDays(date, 7 * (page - index));
                return (
                  <Pressable
                    key={i}
                    accessible={current}
                    testID={current ? 'day-' + day : undefined}
                    accessibilityRole="button"
                    accessibilityLabel={dayTitle(day, locale)}
                    accessibilityState={{ selected }}
                    aria-pressed={selected}
                    style={s.day}
                    onPress={() => (day === date ? props.onOpen() : onDate(day))}
                  >
                    <Text
                      adjustsFontSizeToFit
                      numberOfLines={web ? undefined : 1}
                      style={s.weekday}
                    >
                      {props.weekday(day)}
                    </Text>
                    <Text
                      style={[
                        { color: colors.text },
                        s.number,
                        selected && s.selected,
                        day === today && s.today,
                      ]}
                    >
                      {Number(day.slice(-2))}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

// React Native Web would wrap every page to snap it. The spacer must not snap.
const snap = { scrollSnapType: 'x mandatory', overscrollBehaviorX: 'contain' } as ViewStyle;
const snapPage = { scrollSnapAlign: 'start', scrollSnapStop: 'always' } as ViewStyle;

const s = themedStyles(() => ({
  // Use up to six points of the day screen's padding on each side at 320.
  strip: { alignSelf: 'center', width: '100%', minWidth: MIN_WIDTH },
  week: { flexDirection: 'row' },
  day: { flex: 1, minWidth: 0, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  weekday: { maxWidth: '100%', textAlign: 'center', fontSize: 12, color: colors.muted },
  number: {
    fontWeight: '700',
    minWidth: 32,
    textAlign: 'center',
    borderRadius: 20,
    overflow: 'hidden',
    lineHeight: 30,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  selected: { borderColor: colors.accent },
  today: { backgroundColor: colors.accent, color: colors.onAccent },
}));
