import { clockText } from '../american';
import { useId, useState } from 'react';
import { Platform, Switch, Text, View } from 'react-native';
import { TimeWheels } from '../CalendarTimePicker';
import { FieldError } from '../formFields';
import type { Interval } from '../hours';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, Pressable, switchTouchTarget } from '../ui';
import { themedStyles } from '../theme';

/** From – to as two buttons; the pressed one opens the hour and minute wheels below. */
export function HoursRow(props: {
  label: string;
  /** null = a day off. */
  value: Interval | null;
  onChange: (value: Interval) => void;
  /** Weekly hours: works / day off. */
  onToggle?: (on: boolean) => void;
  breaks?: Interval[];
  onRemoveBreak?: (index: number) => void;
  error?: string;
  disabled: boolean;
  divided?: boolean;
  t: Dictionary;
}) {
  const { label, value, onToggle, disabled, t } = props;
  const s = t.schedule;
  const [open, setOpen] = useState<'start' | 'end' | null>(null);
  const errorId = useId();
  const time = (key: 'start' | 'end') => {
    if (!value) return null;
    const expanded = open === key && !disabled;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${key === 'start' ? s.timeFrom : s.timeTo} ${clockText(value[key])}`}
        accessibilityState={{ expanded, disabled }}
        aria-expanded={expanded}
        aria-invalid={!!props.error}
        aria-describedby={props.error ? errorId : undefined}
        accessibilityHint={props.error}
        disabled={disabled}
        onPress={() => setOpen(expanded ? null : key)}
        style={[styles.time, expanded && styles.timeOpen, !!props.error && styles.timeBad]}
      >
        <Text style={styles.timeText}>{clockText(value[key])}</Text>
      </Pressable>
    );
  };
  return (
    <View
      role="group"
      accessibilityLabel={label}
      aria-invalid={!!props.error}
      aria-describedby={props.error ? errorId : undefined}
      style={[styles.block, props.divided && styles.divided]}
    >
      <View style={styles.row}>
        <Text style={[styles.name, !!onToggle && styles.weekday]}>{label}</Text>
        <View style={styles.controls}>
          {value ? (
            <View style={styles.times}>
              {time('start')}
              <Text aria-hidden style={styles.timeText}>
                –
              </Text>
              {time('end')}
            </View>
          ) : (
            <Text style={styles.off}>{s.dayOff}</Text>
          )}
          {onToggle ? (
            <Switch
              style={switchTouchTarget}
              accessibilityLabel={label}
              accessibilityState={{ checked: !!value, disabled }}
              disabled={disabled}
              value={!!value}
              onValueChange={(on) => {
                setOpen(null);
                onToggle(on);
              }}
              trackColor={{ true: colors.accent, false: colors.line }}
              thumbColor={value ? colors.onAccent : colors.knob}
              {...Platform.select({ web: { activeThumbColor: colors.onAccent } })}
            />
          ) : null}
        </View>
      </View>
      {value && open && !disabled ? (
        <TimeWheels
          key={open}
          value={value[open]}
          step={5}
          end={open === 'end'}
          label={`${label}: ${open === 'start' ? s.timeFrom : s.timeTo}`}
          onChange={(next) => props.onChange({ ...value, [open]: next })}
          t={t}
        />
      ) : null}
      {(props.breaks ?? []).map((pause, index) =>
        // Two shifts that touch have no break between them.
        pause.start === pause.end ? null : (
          <View key={index} style={styles.breakRow}>
            <Text style={styles.breakText}>
              {s.break} {clockText(pause.start)}–{clockText(pause.end)}
            </Text>
            {props.onRemoveBreak ? (
              <Button
                kind="link"
                compact
                label="×"
                a11yLabel={`${s.breakRemove}: ${label} ${clockText(`${pause.start}–${pause.end}`)}`}
                disabled={disabled}
                onPress={() => props.onRemoveBreak!(index)}
              />
            ) : null}
          </View>
        ),
      )}
      <FieldError nativeID={errorId} message={props.error} />
    </View>
  );
}

/** "+ Przerwa": the hours of a break and, for the week, the days that get it. */
export function BreakForm(props: {
  /** Working days of the week; left out for one date. */
  days?: { weekday: number; name: string }[];
  t: Dictionary;
  disabled: boolean;
  /** Puts the break in; the name of the first day it does not fit, or null. */
  onAdd: (pause: Interval, weekdays: number[]) => string | null;
  onCancel: () => void;
}) {
  const { days, t, disabled } = props;
  const s = t.schedule;
  const [pause, setPause] = useState<Interval>({ start: '13:00', end: '14:00' });
  const [chosen, setChosen] = useState(() => (days ?? []).map((day) => day.weekday));
  // A working day can be switched off while the break form stays open.
  const selected = chosen.filter((weekday) => days?.some((day) => day.weekday === weekday));
  const [badDay, setBadDay] = useState<string | null>(null);
  const problem =
    badDay !== null && (!days || days.some((day) => day.name === badDay))
      ? fill(s.badBreak, { day: badDay })
      : undefined;
  return (
    <Card>
      <HoursRow
        label={s.break}
        value={pause}
        disabled={disabled}
        error={problem}
        onChange={(next) => {
          setBadDay(null);
          setPause(next);
        }}
        t={t}
      />
      {days ? (
        <View role="group" accessibilityLabel={s.breakDays} style={styles.days}>
          {days.map(({ weekday, name }) => {
            const on = chosen.includes(weekday);
            return (
              <Pressable
                key={weekday}
                accessibilityRole="checkbox"
                accessibilityLabel={`${s.break}: ${name}`}
                accessibilityState={{ checked: on, disabled }}
                aria-checked={on}
                disabled={disabled}
                onPress={() => {
                  setBadDay(null);
                  setChosen(on ? chosen.filter((day) => day !== weekday) : [...chosen, weekday]);
                }}
                style={[styles.dayChip, on && styles.dayChipOn]}
              >
                <Text style={[styles.dayText, on && { color: colors.onAccent }]}>{name}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View style={styles.actions}>
        <Button
          label={s.breakSave}
          disabled={disabled || (!!days && selected.length === 0)}
          onPress={() => {
            setBadDay(props.onAdd(pause, selected));
          }}
        />
        <Button kind="link" disabled={disabled} label={s.cancel} onPress={props.onCancel} />
      </View>
    </Card>
  );
}

const styles = themedStyles(() => ({
  block: { paddingVertical: 4 },
  divided: { borderTopWidth: 1, borderTopColor: colors.line },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  name: {
    maxWidth: '100%',
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  weekday: { textTransform: 'capitalize' },
  controls: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    justifyContent: 'flex-end',
    columnGap: 12,
    minHeight: 52,
  },
  times: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 },
  time: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    backgroundColor: colors.card,
  },
  timeOpen: { borderColor: colors.accent },
  timeBad: { borderColor: colors.danger },
  timeText: { fontSize: 15, fontWeight: '600', color: colors.ink },
  off: { flexGrow: 1, textAlign: 'center', fontSize: 15, color: colors.muted },
  breakRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  breakText: { flexShrink: 1, fontSize: 14, color: colors.muted },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  dayChip: {
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    backgroundColor: colors.card,
  },
  dayChipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  dayText: { fontSize: 14, color: colors.ink, textTransform: 'capitalize' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
}));
