import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  Text,
  TextInput,
  View,
  type ViewInstance,
} from 'react-native';
import { ApiError, type ClientApi, type Hold } from '../../api';
import { errorText } from '../../errors';
import type { Dictionary } from '../../i18n';
import { Button, colors } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { useAnnounceSelection } from './useAnnounceSelection';
import { themedStyles } from '../../theme';

const ASK_MS = 120_000;
const LESS_MS = 60_000;

/** The answer to holding the same time anew once it was extended 10 times: it stays held. */
export function heldTooLong(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.code === 'SLOT_TAKEN' &&
    Array.isArray(err.details) &&
    err.details.some((detail) => detail?.message === 'HOLD_NOT_EXTENDABLE')
  );
}

/**
 * "2 minutes left. Extend?" (owner 01.01.2027, WCAG 2.2.1), as on the web booking page: one
 * button above the step's button holds the time for 10 more minutes. The focus and the typed
 * data stay; without an answer the hold ends as before.
 */
export function HoldExtend(props: {
  api: ClientApi;
  hold: Hold;
  t: Dictionary;
  disabled: boolean;
  onExtending: (running: boolean) => void;
  onExtended: (expiresAt: string) => void;
  onLost: (error: ApiError) => void;
}) {
  const { api, hold, t } = props;
  const b = t.book;
  const [ending, setEnding] = useState<'two' | 'less' | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  /** Extended 10 times, or the visit should have started already. */
  const [over, setOver] = useState(false);
  useEffect(() => {
    const update = () => {
      const left = Date.parse(hold.expiresAt) - Date.now();
      setEnding(left > ASK_MS ? null : left > LESS_MS ? 'two' : 'less');
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [hold.expiresAt]);

  const shown = ending && (!over || problem);
  // A screen reader hears the question once: the later "less than a minute" is only shown.
  const spoken = shown ? problem || b.extendAsk : '';
  useAnnounceSelection(spoken);

  // Web preview: where the client was, as the button takes the focus.
  const strip = useRef<ViewInstance>(null);
  const place = useRef<HTMLElement | null>(null);
  const inStrip = (node: Element | null) =>
    !!node && !!(strip.current as unknown as HTMLElement | null)?.contains(node);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const remember = () => {
      const now = document.activeElement as HTMLElement | null;
      if (!inStrip(now)) place.current = now;
    };
    remember();
    document.addEventListener('focusin', remember);
    return () => document.removeEventListener('focusin', remember);
  }, []);
  function giveFocusBack() {
    if (Platform.OS !== 'web') {
      const field = TextInput.State.currentlyFocusedInput();
      if (field) AccessibilityInfo.sendAccessibilityEvent(field, 'focus');
      return;
    }
    const now = document.activeElement;
    if (now && now !== document.body && !inStrip(now)) return;
    const back = place.current;
    const target =
      back?.isConnected && back !== document.body
        ? back
        : document.querySelector<HTMLElement>('[role="heading"][tabindex="-1"]');
    target?.focus({ preventScroll: true });
  }

  async function extend() {
    if (busy) return;
    setBusy(true);
    setProblem('');
    props.onExtending(true);
    try {
      const { expiresAt, extensionsLeft } = await withNetworkTimeout(api.extendHold(hold));
      setOver(extensionsLeft === 0);
      giveFocusBack();
      props.onExtended(expiresAt);
    } catch (error) {
      if (error instanceof ApiError && ['HOLD_EXPIRED', 'NOT_FOUND'].includes(error.code ?? '')) {
        props.onLost(error);
        return;
      }
      if (error instanceof ApiError && error.code === 'HOLD_NOT_EXTENDABLE') {
        setOver(true);
        setProblem(b.extendRefused);
        giveFocusBack();
      } else setProblem(errorText(error, t));
    } finally {
      setBusy(false);
      props.onExtending(false);
    }
  }

  return (
    <>
      {Platform.OS === 'web' ? (
        <Text role="status" aria-live="polite" style={styles.said}>
          {spoken}
        </Text>
      ) : null}
      {shown ? (
        <View ref={strip} testID="hold-extend" style={styles.strip}>
          <Text aria-hidden={Platform.OS === 'web'} style={styles.text}>
            {problem || (ending === 'less' ? b.extendAskLess : b.extendAsk)}
          </Text>
          {over ? null : (
            <Button
              label={b.extendHold}
              busy={busy}
              disabled={props.disabled}
              onPress={() => void extend()}
            />
          )}
        </View>
      ) : null}
    </>
  );
}

const styles = themedStyles(() => ({
  said: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  strip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    rowGap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  text: { flexShrink: 1, fontSize: 16, fontWeight: '600', color: colors.ink },
}));
