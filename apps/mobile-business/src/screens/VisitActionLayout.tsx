import { FormScrollView as ScrollView } from '../FormScrollView';
import type { ReactNode, Ref } from 'react';
import { StyleSheet, View, type ScrollViewInstance, type ViewStyle } from 'react-native';
import { colors } from '../ui';

export function VisitActionLayout({
  scrollRef,
  children,
  action,
  error,
  contentStyle,
}: {
  scrollRef?: Ref<ScrollViewInstance>;
  children: ReactNode;
  action: ReactNode;
  error?: ReactNode;
  contentStyle: ViewStyle;
}) {
  return (
    <View style={styles.screen}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {action && (
        <View style={styles.footer}>
          {error}
          <View style={styles.pill}>{action}</View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  footer: { paddingHorizontal: 16, paddingVertical: 8, gap: 4, backgroundColor: colors.card },
  pill: { borderRadius: 999, overflow: 'hidden' },
});
