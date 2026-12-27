import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { AppState, BackHandler, Platform, StyleSheet, View } from 'react-native';
import type { Calendar, Locale } from '../api';
import { todayIn } from '../day';
import type { Dictionary } from '../i18n';
import { SettleContext, type Gate, type Screen } from '../settleHold';
import { returnsIn, settleKey, windowOpen, type Closed, type Settle } from '../settleWindow';
import type { SalonChoice } from './SalonsScreen';
import { SettleWindow } from './SettleWindow';

/**
 * The day screen tells the window what the newest calendar says and how to open "My day".
 * Returns the unsettled shift for the strip above the calendar.
 */
export function useSettleDay(calendar: Calendar | null, screen: Screen): Settle | null {
  const gate = useContext(SettleContext);
  const [settle, setSettle] = useState<Settle | null>(null);
  useEffect(() => {
    // Another day is still loading: keep what is known.
    if (!calendar) return;
    const next = calendar.settle ?? null;
    setSettle(next);
    gate?.report(next);
  }, [calendar, gate]);
  useEffect(() => {
    gate?.screen(screen);
    gate?.claimBack();
  });
  return settle;
}

/** Shows "Settle your day" over whichever screen a specialist is on. */
export function SettleGate(props: {
  salon: SalonChoice;
  timeZone: string;
  t: Dictionary;
  locale: Locale;
  onChangeSalon?: () => void;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const [settle, setSettle] = useState<Settle | null>(null);
  const [closed, setClosed] = useState<Closed | null>(null);
  const [holds, setHolds] = useState(0);
  const [settling, setSettling] = useState<string>();
  const [, tick] = useState(0);
  const openDay = useRef<Screen['open']>(() => undefined);
  const back = useRef<(() => void) | null>(null);
  const gate = useMemo<Gate>(
    () => ({
      hold() {
        setHolds((n) => n + 1);
        return () => setHolds((n) => n - 1);
      },
      report: setSettle,
      screen(screen) {
        openDay.current = screen.open;
        setSettling(screen.settling);
      },
      claimBack: () => back.current?.(),
    }),
    [],
  );

  // Every opening of the app brings a closed window back at once.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setClosed(null);
    });
    return () => subscription.remove();
  }, []);

  const now = Date.now();
  const wait = settle && returnsIn(settle, closed, now);
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => tick((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [wait]);

  const open =
    props.salon.role === 'staff' && windowOpen({ settle, closed, settling, held: holds > 0, now });
  const close = () => {
    if (settle && !settle.required) setClosed({ key: settleKey(settle), at: Date.now() });
  };
  const latestClose = useRef(close);
  latestClose.current = close;
  useEffect(() => {
    if (!open) return;
    let subscription: { remove: () => void } | undefined;
    back.current = () => {
      subscription?.remove();
      subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        latestClose.current();
        return true;
      });
    };
    back.current();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      latestClose.current();
    };
    if (Platform.OS === 'web') document.addEventListener('keydown', escape, true);
    return () => {
      if (Platform.OS === 'web') document.removeEventListener('keydown', escape, true);
      back.current = null;
      subscription?.remove();
    };
  }, [open]);

  const behind = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    // The keyboard must not reach the calendar behind the window in a browser either.
    if (Platform.OS === 'web' && behind.current)
      (behind.current as unknown as HTMLElement).inert = open;
  }, [open]);

  return (
    <SettleContext.Provider value={gate}>
      <View
        ref={behind}
        style={styles.fill}
        pointerEvents={open ? 'none' : 'auto'}
        aria-hidden={open}
      >
        {props.children}
      </View>
      {open && settle && (
        <SettleWindow
          key={settleKey(settle)}
          settle={settle}
          today={todayIn(props.timeZone)}
          currency={props.salon.currency}
          t={props.t}
          locale={props.locale}
          onSettle={() => {
            // Leaving "My day" unfinished counts as closing the window.
            close();
            openDay.current(settle.date);
          }}
          onClose={close}
          onChangeSalon={props.onChangeSalon}
          onSignOut={props.onSignOut}
        />
      )}
    </SettleContext.Provider>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
