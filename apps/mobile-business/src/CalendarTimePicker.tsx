import { clockText, hourText } from './american';
import { useRef, useState, useLayoutEffect, type ComponentRef } from 'react';
import { Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { colors, Button, Pressable } from './ui';
import { clock, minutes, salonStep } from './calendarTouch';
import type { Dictionary } from './i18n';

function Wheel({
  values,
  field,
  value,
  label,
  text = (n) => String(n).padStart(2, '0'),
  spoken = String,
  onChange,
}: {
  values: number[];
  field: string;
  value: number;
  label: string;
  text?: (n: number) => string;
  spoken?: (n: number) => string;
  onChange: (v: number) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const row = Math.ceil(44 * Math.max(1, fontScale));
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const settled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The other wheel may change while this one is settling.
  const currentChange = useRef(onChange);
  useLayoutEffect(() => {
    currentChange.current = onChange;
  }, [onChange]);
  const position = Math.max(0, values.indexOf(value));
  useLayoutEffect(() => {
    ref.current?.scrollTo({ y: position * row, animated: false });
    return () => clearTimeout(settled.current);
  }, [position, row, values.length]);
  return (
    <View role="group" accessibilityLabel={field + ' · ' + label} style={{ flex: 1, minWidth: 56 }}>
      <Text style={{ textAlign: 'center', color: colors.muted }}>{label}</Text>
      <View style={{ height: row * 3 }}>
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: row,
            height: row,
            left: 0,
            right: 0,
            backgroundColor: colors.soft,
            borderRadius: 8,
          }}
        />
        <ScrollView
          ref={ref}
          nestedScrollEnabled
          snapToInterval={row}
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingVertical: row }}
          scrollEventThrottle={32}
          onScroll={
            Platform.OS === 'web'
              ? (event) => {
                  // React Native Web can deliver the final scroll event after unmount.
                  if (!ref.current) return;
                  clearTimeout(settled.current);
                  const index = Math.max(
                    0,
                    Math.min(
                      values.length - 1,
                      Math.round(event.nativeEvent.contentOffset.y / row),
                    ),
                  );
                  if (event.nativeEvent.contentOffset.y === position * row) return;
                  settled.current = setTimeout(() => {
                    ref.current?.scrollTo({ y: index * row, animated: false });
                    if (index !== position) currentChange.current(values[index]!);
                  }, 140);
                }
              : undefined
          }
          onMomentumScrollEnd={(e) =>
            onChange(
              values[
                Math.max(
                  0,
                  Math.min(values.length - 1, Math.round(e.nativeEvent.contentOffset.y / row)),
                )
              ]!,
            )
          }
          onScrollEndDrag={(e) => {
            if (!e.nativeEvent.velocity?.y)
              onChange(
                values[
                  Math.max(
                    0,
                    Math.min(values.length - 1, Math.round(e.nativeEvent.contentOffset.y / row)),
                  )
                ]!,
              );
          }}
        >
          {values.map((n) => (
            <Pressable
              key={n}
              accessibilityRole="button"
              accessibilityLabel={label + ' ' + spoken(n)}
              accessibilityState={{ selected: n === value }}
              aria-pressed={n === value}
              onPress={() => {
                clearTimeout(settled.current);
                onChange(n);
                ref.current?.scrollTo({ y: values.indexOf(n) * row, animated: false });
              }}
              style={{ height: row, alignItems: 'center', justifyContent: 'center' }}
            >
              <Text style={{ color: colors.text, fontWeight: n === value ? '700' : '400' }}>
                {text(n)}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}
/** The hour and minute wheels; a minute off the step stays on the list. */
export function TimeWheels({
  value,
  step: requestedStep,
  end,
  label,
  onChange,
  t,
}: {
  value: string;
  step: number;
  end?: boolean;
  label: string;
  onChange: (value: string) => void;
  t: Dictionary;
}) {
  const step = salonStep(requestedStep);
  const total = minutes(value),
    hour = Math.floor(total / 60),
    minute = total % 60;
  const options = hour === 24 ? [0] : Array.from({ length: 60 / step }, (_, i) => i * step);
  if (!options.includes(minute)) options.push(minute);
  return (
    <View style={{ flexDirection: 'row' }}>
      <Wheel
        field={label}
        label={t.touch.hours}
        values={Array.from({ length: end ? 25 : 24 }, (_, i) => i)}
        value={hour}
        text={(n) => hourText(n, String(n).padStart(2, '0'))}
        spoken={(n) => hourText(n, String(n))}
        onChange={(n) => onChange(clock(n * 60 + (n === 24 ? 0 : minute)))}
      />
      <Wheel
        field={label}
        label={t.touch.minutes}
        values={options.sort((a, b) => a - b)}
        value={minute}
        onChange={(n) => onChange(clock(hour * 60 + n))}
      />
    </View>
  );
}
export function CalendarTimePicker({
  value,
  step: requestedStep,
  end,
  label,
  onChange,
  t,
  disabled,
}: {
  value: string;
  step: number;
  end?: boolean;
  label: string;
  onChange: (value: string) => void;
  t: Dictionary;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { width } = useWindowDimensions();
  if (Platform.OS === 'web' && width >= 700) {
    const step = salonStep(requestedStep);
    const total = minutes(value);
    const times = Array.from({ length: 1440 / step + (end ? 1 : 0) }, (_, i) => i * step);
    if (!times.includes(total)) times.push(total);
    return (
      <View>
        <Text style={{ color: colors.text }}>{label}</Text>
        <select
          aria-label={label}
          value={value}
          disabled={disabled}
          style={{ fontSize: '1.125rem', minHeight: 44 }}
          onChange={(e) => onChange(e.target.value)}
        >
          {times
            .sort((a, b) => a - b)
            .map((n) => (
              <option key={n} value={clock(n)}>
                {clockText(clock(n))}
              </option>
            ))}
        </select>
      </View>
    );
  }
  return (
    <View>
      <Button
        label={label + ' · ' + clockText(value)}
        kind="secondary"
        expanded={open && !disabled}
        disabled={disabled}
        onPress={() => setOpen(!open)}
      />
      {open && !disabled ? (
        <TimeWheels
          value={value}
          step={requestedStep}
          end={end}
          label={label}
          onChange={onChange}
          t={t}
        />
      ) : null}
    </View>
  );
}
