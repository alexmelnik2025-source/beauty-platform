import { clockText, hourText } from './american';
import { createContext, useContext, useEffect, useReducer, type ReactNode } from 'react';
import { AppState, Text, useWindowDimensions, View } from 'react-native';
import { serverNow } from './serverClock';
import { clock, minutes } from './calendarTouch';
import { timeIn, todayIn } from './day';
import { useTabPage } from './tabPage';
import { colors } from './ui';
import { themedStyles } from './theme';

const MINUTE = 60_000;
/** Line height of the hour scale before the phone's text size is applied. */
const LABEL = 14;

/** Minutes since the salon's midnight, or NaN when `date` is not today there. */
export function nowMinute(date: string, timezone: string, now = new Date(serverNow())) {
  return date === todayIn(timezone, now) ? minutes(timeIn(now.toISOString(), timezone)) : NaN;
}

/** Tick just after every new minute while the app is open, and at once on returning to it. */
export function watchMinutes(tick: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        tick();
        schedule();
      },
      MINUTE - (serverNow() % MINUTE) + 50,
    );
  };
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'background') clearTimeout(timer);
    else {
      tick();
      schedule();
    }
  });
  if (AppState.currentState !== 'background') schedule();
  return () => {
    clearTimeout(timer);
    subscription.remove();
  };
}

const NowContext = createContext(NaN);

/** Only the line and the hour scale read the minute, so visit cards do not render again. */
export function CalendarNow({
  date,
  timezone,
  children,
}: {
  date: string;
  timezone: string;
  children: ReactNode;
}) {
  const active = useTabPage();
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => (active ? watchMinutes(tick) : undefined), [active]);
  return <NowContext.Provider value={nowMinute(date, timezone)}>{children}</NowContext.Provider>;
}

type Hours = { begin: number; finish: number; scale: number };

/** Adjacent columns draw their part at the same height, which makes one line across the salon. */
export function NowLine({ begin, finish, scale }: Hours) {
  const minute = useContext(NowContext);
  if (!(minute >= begin && minute < finish)) return null;
  return (
    <View
      testID="calendar-now-line"
      pointerEvents="none"
      style={[styles.line, { top: (minute - begin) * scale }]}
    />
  );
}

export function HourScale({ begin, finish, scale }: Hours) {
  const minute = useContext(NowContext);
  const { fontScale } = useWindowDimensions();
  const height = LABEL * fontScale;
  // Centre the time on the line, but keep the last minutes inside the rounded calendar.
  const top =
    minute >= begin && minute < finish
      ? Math.min((minute - begin) * scale - height / 2, (finish - begin) * scale - height)
      : null;
  return (
    <>
      {Array.from({ length: (finish - begin) / 60 }, (_, i) => {
        const hour = i * 60 * scale;
        if (top !== null && Math.abs(top - hour) < height) return null;
        return (
          <Text key={i} style={[styles.tick, { top: hour }]}>
            {hourText(begin / 60 + i, clock(begin + i * 60))}
          </Text>
        );
      })}
      {top !== null && (
        <Text testID="calendar-now-time" style={[styles.tick, styles.time, { top }]}>
          {clockText(clock(minute))}
        </Text>
      )}
    </>
  );
}

const styles = themedStyles(() => ({
  line: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: colors.now },
  tick: { position: 'absolute', fontSize: 10, color: colors.muted, left: 3 },
  time: { color: colors.now, fontWeight: '700', lineHeight: LABEL },
}));
