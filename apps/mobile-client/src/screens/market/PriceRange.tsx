import { useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import type { Locale } from '../../api';
import { marketPrice } from '../../shop';
import { colors } from '../../ui';
import { marketWords } from '../marketWords';
import type { Filters } from './catalog';

export function PriceRange({
  range,
  selection,
  onChange,
  locale,
}: {
  range: { min: number; max: number; currency: string };
  selection: Filters;
  onChange: (filters: Filters) => void;
  locale: Locale;
}) {
  const [width, setWidth] = useState(0);
  const start = useRef(0);
  const { min, max, currency } = range;
  const span = max - min;
  const low = selection.min ?? min,
    high = selection.max ?? max;
  const words = marketWords[locale];
  const format = (price: number) => marketPrice(price, currency, locale);
  const fraction = (value: number) => (value - min) / span;
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.labels}>
        <Text>
          {words.min} {format(low)}
        </Text>
        <Text>
          {words.max} {format(high)}
        </Text>
      </View>
      <View
        style={{ height: 44, justifyContent: 'center' }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      >
        <View style={{ height: 3, marginHorizontal: 12, backgroundColor: colors.line }}>
          <View
            style={{
              height: 3,
              backgroundColor: colors.ink,
              marginLeft: `${fraction(low) * 100}%`,
              marginRight: `${(1 - fraction(high)) * 100}%`,
            }}
          />
        </View>
        {Platform.OS === 'web' && (
          <style>{`
        .market-range { position:absolute; width:100%; margin:0; height:44px; background:transparent; appearance:none; pointer-events:none; }
        .market-range::-webkit-slider-thumb { appearance:none; cursor:grab; pointer-events:auto; background:white; width:24px; height:24px; border:2px solid #111; border-radius:50%; }
        .market-range::-moz-range-thumb { cursor:grab; pointer-events:auto; background:white; width:20px; height:20px; border:2px solid #111; border-radius:50%; }
      `}</style>
        )}
        {(['min', 'max'] as const).map((key) => {
          const value = key === 'min' ? low : high;
          const label = words.price + ' ' + words[key];
          const change = (next: number) => {
            const bounded =
              key === 'min'
                ? Math.max(min, Math.min(next, high))
                : Math.min(max, Math.max(next, low));
            onChange({ ...selection, [key]: bounded === range[key] ? undefined : bounded });
          };
          const step = Math.min(100, span);
          if (Platform.OS === 'web')
            return (
              <input
                key={key}
                type="range"
                className="market-range"
                aria-label={label}
                aria-valuetext={format(value)}
                min={min}
                max={max}
                value={value}
                style={{ zIndex: key === 'min' && low === max ? 1 : 0 }}
                onChange={(event) => change(Number(event.target.value))}
                onKeyDown={(event) => {
                  if (['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown'].includes(event.key)) {
                    event.preventDefault();
                    change(value + (['ArrowRight', 'ArrowUp'].includes(event.key) ? step : -step));
                  }
                }}
              />
            );
          return (
            <View
              key={key}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel={label}
              accessibilityValue={{
                min: key === 'min' ? min : low,
                max: key === 'max' ? max : high,
                now: value,
                text: format(value),
              }}
              accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
              onAccessibilityAction={(e) =>
                change(value + (e.nativeEvent.actionName === 'increment' ? step : -step))
              }
              style={[
                styles.target,
                {
                  left: (width - 24) * fraction(value) - 10,
                  zIndex: key === 'min' && low === max ? 1 : 0,
                },
              ]}
              onStartShouldSetResponder={() => true}
              onResponderTerminationRequest={() => false}
              onResponderGrant={(e) => {
                start.current = e.nativeEvent.pageX - fraction(value) * (width - 24);
              }}
              onResponderMove={(e) =>
                change(
                  Math.round(
                    min + (span * (e.nativeEvent.pageX - start.current)) / Math.max(1, width - 24),
                  ),
                )
              }
            >
              <View style={styles.knob} />
            </View>
          );
        })}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  labels: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between' },
  target: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'absolute',
  },
  knob: { width: 24, height: 24, borderWidth: 2, borderRadius: 12, backgroundColor: colors.card },
});
