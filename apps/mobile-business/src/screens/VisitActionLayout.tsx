import { FormScrollView as ScrollView } from '../FormScrollView';
import { Children, isValidElement, type ReactNode, type Ref } from 'react';
import type { AppointmentDetail, Locale } from '../api';
import { promoLine } from '../promoCodes';
import { StyleSheet, Text, View, type ScrollViewInstance, type ViewStyle } from 'react-native';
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
        {/* The summary stays visible on paid and read-only visits too, when there is no coupon editor. */}
        {Children.map(children, (child) => {
          if (
            !isValidElement<{ visit?: AppointmentDetail; locale?: Locale; timeZone?: string }>(
              child,
            )
          )
            return child;
          const { visit, locale, timeZone } = child.props;
          if (!timeZone || !locale || !visit?.promoCode) return child;
          return (
            <>
              {child}
              <Text style={styles.promo}>{promoLine(visit.promoCode, locale)}</Text>
            </>
          );
        })}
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
  promo: { fontSize: 16, fontWeight: '600', color: colors.ink },
  screen: { flex: 1, backgroundColor: colors.background },
  footer: { paddingHorizontal: 16, paddingVertical: 8, gap: 4, backgroundColor: colors.card },
  pill: { borderRadius: 24, overflow: 'hidden' },
});
