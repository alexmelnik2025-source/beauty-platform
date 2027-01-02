import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useEffect,
  type ReactNode,
  type ComponentProps,
} from 'react';
import {
  BackHandler,
  Platform,
  type ScrollViewProps,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { FormScrollView } from '../FormScrollView';
import { Button, colors, Pressable } from '../ui';
import { themedStyles } from '../theme';

type CloseAction = ComponentProps<typeof Button>;
const CloseContext = createContext<((action: CloseAction | null) => void) | null>(null);

// The till owns the form and write lock. Only its launch button belongs in the fixed footer.
export function DayCloseButton(props: CloseAction) {
  const display = useContext(CloseContext);
  useLayoutEffect(() => {
    if (!display) return;
    display(props);
    return () => display(null);
  }, [display, props]);
  return display ? null : <Button {...props} />;
}

// A layer without a size drops its scroll position. Keep it in place, unseen and out of reach.
export const hiddenLayer = {
  ...StyleSheet.absoluteFill,
  opacity: 0,
  ...(Platform.OS === 'web' && { visibility: 'hidden' }),
};

/** One step of the day summary. The steps below stay mounted, so Back returns to the same place. */
export function DaySummaryScreen({
  testID = 'day-summary',
  back,
  title,
  spokenTitle,
  subtitle,
  hidden = false,
  onBack,
  children,
  refreshProps,
}: {
  testID?: string;
  /** The name of the step below. */
  back: string;
  title: string;
  spokenTitle?: string;
  subtitle?: string;
  /** Another step covers this one. */
  hidden?: boolean;
  onBack: () => void;
  children: ReactNode;
  refreshProps: ScrollViewProps;
}) {
  const scroll = useRef<ScrollViewInstance>(null);
  const [action, display] = useState<CloseAction | null>(null);
  // The second tap of a double tap must not reach what appears in place of the button.
  const [guard, setGuard] = useState(false);
  useEffect(() => {
    if (!guard) return;
    const timer = setTimeout(() => setGuard(false), 400);
    return () => clearTimeout(timer);
  }, [guard]);
  useEffect(() => {
    if (hidden) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack, hidden]);
  return (
    <View
      style={hidden ? hiddenLayer : styles.screen}
      aria-hidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      pointerEvents={hidden ? 'none' : 'auto'}
      testID={testID + '-screen'}
    >
      <Pressable
        testID={testID + '-back'}
        accessibilityRole="button"
        accessibilityLabel={back}
        onPress={onBack}
        style={styles.back}
      >
        <Text style={styles.link}>‹ {back}</Text>
      </Pressable>
      <CloseContext.Provider value={display}>
        <FormScrollView
          ref={scroll}
          {...refreshProps}
          testID={testID + '-scroll'}
          contentContainerStyle={styles.content}
        >
          <View style={styles.heading}>
            <Text accessibilityRole="header" accessibilityLabel={spokenTitle} style={styles.title}>
              {title}
            </Text>
            {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
          </View>
          {children}
        </FormScrollView>
      </CloseContext.Provider>
      {action && (
        <View style={styles.footer}>
          <Button
            {...action}
            onPress={() => {
              setGuard(true);
              action.onPress();
              requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: false }));
            }}
          />
        </View>
      )}
      {guard && <View style={styles.guard} />}
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: colors.background },
  footer: {
    padding: 12,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  guard: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 96 },
  back: { alignSelf: 'flex-start', paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
  link: { fontSize: 16, fontWeight: '600', color: colors.ink },
  content: { padding: 12, paddingBottom: 64, gap: 12 },
  heading: { gap: 4 },
  title: {
    fontSize: 26,
    fontWeight: '700',
    color: colors.ink,
  },
  subtitle: { fontSize: 15, color: colors.muted },
}));
