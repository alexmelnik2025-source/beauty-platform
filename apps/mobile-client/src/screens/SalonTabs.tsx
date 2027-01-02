import { useLargeText } from './useLargeText';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { colors, Pressable } from '../ui';
import { tabs, type Tab } from './salonSections';
import { themedStyles, useBranded } from '../theme';

export function SalonTabs({
  active,
  labels,
  onSelect,
  onLayout,
}: {
  active: Tab;
  /** A section without a label has nothing to show and gets no tab. */
  labels: Partial<Record<Tab, string>>;
  onSelect: (tab: Tab) => void;
  onLayout: (event: LayoutChangeEvent) => void;
}) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [width, setWidth] = useState(0);
  const [widths, setWidths] = useState<Partial<Record<Tab, number>>>({});
  const shown = tabs.filter((tab) => labels[tab]);
  const names = shown.map((tab) => labels[tab]).join('\n');
  const index = shown.indexOf(active);
  const count = shown.length;
  const longest = Math.max(0, ...shown.map((tab) => widths[tab] ?? 0));
  // Four short names fit one row; with the shop the bar is roomier and scrolls sideways.
  const room = count > 4 ? 28 : 10;
  const size = large && width ? width / 2 : Math.max(width / count, longest + room);
  useEffect(() => {
    if (!width) return;
    const x = index === count - 1 ? count * size - width : (index + 0.5) * size - width / 2;
    scroll.current?.scrollTo({ x: Math.max(0, x), animated: false });
  }, [index, count, width, size, large, names]);

  return (
    <View style={styles.header} onLayout={onLayout}>
      <View style={styles.track}>
        <ScrollView
          horizontal
          ref={scroll}
          role="tablist"
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        >
          {shown.map((tab) => (
            <Pressable
              key={tab}
              role="tab"
              accessibilityLabel={labels[tab]}
              aria-selected={active === tab}
              onPress={() => onSelect(tab)}
              style={[
                styles.tab,
                large && width ? { width: size, paddingVertical: 8 } : { minWidth: size },
              ]}
            >
              {active === tab && <View style={styles.selected} />}
              <Text
                numberOfLines={large ? undefined : 1}
                style={[
                  styles.label,
                  large && { flexShrink: 1, textAlign: 'center', lineHeight: undefined },
                  active === tab && styles.active,
                ]}
                onLayout={(e) => {
                  if (large) return;
                  const measured = Math.ceil(e.nativeEvent.layout.width);
                  if (Number.isFinite(measured) && measured > 0)
                    setWidths((prev) =>
                      prev[tab] === measured ? prev : { ...prev, [tab]: measured },
                    );
                }}
              >
                {labels[tab]}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

const sheet = themedStyles(() => ({
  header: { backgroundColor: colors.card, paddingHorizontal: 12, paddingBottom: 8, paddingTop: 4 },
  track: {
    backgroundColor: colors.soft,
    borderRadius: 14,
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  tab: {
    paddingHorizontal: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  selected: {
    ...StyleSheet.absoluteFill,
    top: 4,
    bottom: 4,
    borderRadius: 10,
    backgroundColor: colors.segment,
    boxShadow: '0px 1px 3px rgba(0,0,0,0.14)',
  },
  label: { lineHeight: 21, fontSize: 15, fontWeight: '500', color: colors.muted, flexShrink: 0 },
  active: { fontWeight: '700', color: colors.onSegment },
}));
