import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';
import { colors } from '../ui';

export function VisitActionLayout({
  children,
  action,
  error,
  contentStyle,
}: {
  children: ReactNode;
  action: ReactNode;
  error?: ReactNode;
  contentStyle: ViewStyle;
}) {
  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled">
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
