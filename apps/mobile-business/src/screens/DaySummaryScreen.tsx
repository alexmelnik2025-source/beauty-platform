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
  type ScrollViewProps,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { Locale } from '../api';
import { dayTitle } from '../day';
import { FormScrollView } from '../FormScrollView';
import { Button, colors, Pressable } from '../ui';
import { calendarHeaderWords } from './calendarHeaderWords';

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

export function DaySummaryScreen({
  date,
  locale,
  onBack,
  children,
  refreshProps,
}: {
  date: string;
  locale: Locale;
  onBack: () => void;
  children: ReactNode;
  refreshProps: ScrollViewProps;
}) {
  const scroll = useRef<ScrollViewInstance>(null);
  const [action, display] = useState<CloseAction | null>(null);
  const words = calendarHeaderWords[locale];
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);
  return (
    <View style={styles.screen} testID="day-summary-screen">
      <Pressable
        testID="day-summary-back"
        accessibilityRole="button"
        accessibilityLabel={words.back}
        onPress={onBack}
        style={styles.back}
      >
        <Text style={styles.link}>‹ {words.back}</Text>
      </Pressable>
      <CloseContext.Provider value={display}>
        <FormScrollView
          ref={scroll}
          {...refreshProps}
          testID="day-summary-scroll"
          contentContainerStyle={styles.content}
        >
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={styles.title}>
              {words.title}
            </Text>
            <Text style={styles.date}>{dayTitle(date, locale)}</Text>
          </View>
          {children}
        </FormScrollView>
      </CloseContext.Provider>
      {action && (
        <View style={styles.footer}>
          <Button
            {...action}
            onPress={() => {
              action.onPress();
              requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: false }));
            }}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  footer: {
    padding: 12,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  back: { alignSelf: 'flex-start', paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
  link: { fontSize: 16, fontWeight: '600', color: colors.ink },
  content: { padding: 12, paddingBottom: 64, gap: 12 },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    color: colors.ink,
    maxWidth: '100%',
    minWidth: 0,
    flexShrink: 1,
  },
  date: { fontSize: 14, color: colors.muted, flexShrink: 1 },
});
