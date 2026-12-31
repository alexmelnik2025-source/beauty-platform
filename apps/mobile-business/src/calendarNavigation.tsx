import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { useWindowDimensions, type View } from 'react-native';
import type { Calendar } from './api';
import type { CalendarViewport } from './CalendarGrid';
import { hourOffset } from './calendarLoad';

type Mode = 'week' | 'month';
type Jump = { date: string; hour: number; viewport: CalendarViewport };
type Navigation = {
  mode: Mode;
  timeZone: string;
  open: (mode: Mode) => void;
  strip: RefObject<ComponentRef<typeof View> | null>;
  jump: RefObject<Jump | null>;
};

const NavigationContext = createContext<Navigation | null>(null);

/** The day and overview screens replace each other. Keep their handoff scoped to this salon. */
export function CalendarNavigation({
  timeZone,
  children,
}: {
  timeZone: string;
  children: ReactNode;
}) {
  const [mode, open] = useState<Mode>('week');
  const strip = useRef<ComponentRef<typeof View>>(null);
  const jump = useRef<Jump>(null);
  return (
    <NavigationContext.Provider value={{ mode, open, timeZone, strip, jump }}>
      {children}
    </NavigationContext.Provider>
  );
}

export function useCalendarNavigation() {
  const navigation = useContext(NavigationContext);
  if (!navigation) throw new Error('Missing CalendarNavigation');
  return navigation;
}

/** Wait for the selected day to load, including on a retry. */
export function useCalendarJump(calendar: Calendar | null, date: string, staffId: string | null) {
  const { jump, strip } = useCalendarNavigation();
  const { fontScale } = useWindowDimensions();
  useLayoutEffect(() => {
    const target = jump.current;
    if (!target) return;
    if (target.date !== date) {
      jump.current = null;
      return;
    }
    if (calendar?.from !== date) return;
    let active = true;
    const frame = requestAnimationFrame(() => {
      const view = target.viewport.current;
      const content = view?.getInnerViewRef();
      if (!view || !content) return;
      // Measure in content coordinates even if the user has already started scrolling.
      const measuredStrip = strip.current;
      measuredStrip?.measureLayout(content, (_, y, _width, height) => {
        if (
          !active ||
          measuredStrip !== strip.current ||
          jump.current !== target ||
          view !== target.viewport.current
        )
          return;
        let offset: number;
        try {
          offset = hourOffset(calendar, date, staffId, target.hour, fontScale);
        } catch (error) {
          // Incomplete day data or an invalid time zone can prevent layout. Retry on reload.
          if (error instanceof TypeError || error instanceof RangeError) return;
          throw error;
        }
        if (!Number.isFinite(offset)) return;
        jump.current = null;
        view.scrollTo({ y: y + height + offset, animated: false });
      });
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
    };
  }, [calendar, date, staffId, fontScale, jump, strip]);
}
