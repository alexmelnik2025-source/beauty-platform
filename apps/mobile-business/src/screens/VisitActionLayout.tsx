import { FormScrollView as ScrollView } from '../FormScrollView';
import { Children, cloneElement, isValidElement, useState, type ReactNode, type Ref } from 'react';
import {
  Platform,
  ScrollView as ActionScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewProps,
  type ScrollViewInstance,
  type ViewStyle,
} from 'react-native';
import { colors } from '../ui';
import { themedStyles } from '../theme';

function ActionRow({ children, style, ...props }: ViewProps) {
  const { width, fontScale } = useWindowDimensions();
  const [largeText, setLargeText] = useState(false);
  const stack = width < 400 && (fontScale >= 1.5 || largeText);
  return (
    <>
      {/* Web text autosizing leaves fontScale unchanged. Measure one line independently of wrapping. */}
      {Platform.OS === 'web' && (
        <Text
          aria-hidden
          style={[{ color: colors.text }, styles.measure]}
          onLayout={({ nativeEvent }) => setLargeText(nativeEvent.layout.height > 28)}
        >
          M
        </Text>
      )}
      <View style={!stack && styles.pill}>
        <View {...props} style={[style, stack && styles.stack]}>
          {Children.map(children, (child) =>
            stack && isValidElement<ViewProps>(child) && child.type === View
              ? cloneElement(child, { style: [child.props.style, styles.full] })
              : child,
          )}
        </View>
      </View>
    </>
  );
}

export function VisitActionLayout({
  scrollRef,
  scrollableAction,
  children,
  action,
  error,
  contentStyle,
}: {
  scrollableAction?: boolean;
  scrollRef?: Ref<ScrollViewInstance>;
  children: ReactNode;
  action: ReactNode;
  error?: ReactNode;
  contentStyle: ViewStyle;
}) {
  const footer = (
    <View style={styles.footer}>
      {error}
      {isValidElement<ViewProps>(action) &&
      action.type === View &&
      StyleSheet.flatten(action.props.style)?.flexDirection === 'row' ? (
        <ActionRow {...action.props} />
      ) : (
        <View style={styles.pill}>{action}</View>
      )}
    </View>
  );
  return (
    <View style={styles.screen}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {action &&
        (scrollableAction ? (
          <ActionScrollView style={styles.actionScroll} keyboardShouldPersistTaps="handled">
            {footer}
          </ActionScrollView>
        ) : (
          footer
        ))}
    </View>
  );
}

const styles = themedStyles(() => ({
  measure: { position: 'absolute', opacity: 0, fontSize: 16 },
  stack: { flexDirection: 'column' },
  full: { flexGrow: 0, flexBasis: 'auto' },
  screen: { flex: 1, backgroundColor: colors.background },
  actionScroll: { flexGrow: 0, flexShrink: 0, maxHeight: '50%' },
  footer: { paddingHorizontal: 16, paddingVertical: 8, gap: 4, backgroundColor: colors.card },
  pill: { borderRadius: 24, overflow: 'hidden' },
}));
