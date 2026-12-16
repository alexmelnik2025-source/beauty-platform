import { memo } from 'react';
import { Image, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { Locale } from '../api';
import { bestWindows, loadHours, type LoadDay } from '../calendarLoad';
import { clock, minutes } from '../calendarTouch';
import { dayTitle, timeIn } from '../day';
import { fill, type Dictionary } from '../i18n';
import { colors, Pressable } from '../ui';
import { weekDayDescription } from '../week';

export const loadThemes = {
  light: {
    ...colors,
    empty: colors.soft,
    low: '#d8eddf',
    medium: '#9dd5b0',
    high: '#50af70',
    full: '#1d773f',
    onGreen: colors.ink,
    onFull: colors.card,
  },
  dark: {
    background: '#121513',
    card: '#202421',
    ink: '#f6f7f6',
    muted: '#bdc5bf',
    danger: '#ffb4ad',
    empty: '#353a37',
    low: '#c4e6d0',
    medium: '#8dd3a6',
    high: '#53b77c',
    full: '#166939',
    onGreen: colors.ink,
    onFull: colors.card,
  },
};
type Theme = typeof loadThemes.dark;
type Words = Dictionary['week'];
type Props = {
  days: LoadDay[];
  month: string | null;
  locale: Locale;
  w: Words;
  theme: Theme;
  today: string;
  timeZone: string;
  onOpenDay: (date: string, hour?: number) => void;
};

function shade(theme: Theme, percent: number | null) {
  if (!percent) return theme.empty;
  if (percent < 33) return theme.low;
  if (percent < 60) return theme.medium;
  if (percent < 100) return theme.high;
  return theme.full;
}

// The same repeating diagonal tile as the day calendar.
const hatch = {
  uri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAKklEQVR4nGMI8HeTA2IGXBinBBTL4ZXEZ4IcPivk8LkBw8F4JZEV4PQqACFCOjGPHgU9AAAAAElFTkSuQmCC',
};
function Stripes({ theme }: { theme: Theme }) {
  if (Platform.OS === 'web')
    return (
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundImage:
              'repeating-linear-gradient(45deg, transparent 0 5px, ' + theme.ink + ' 5px 8px)',
            opacity: 0.14,
          },
        ]}
      />
    );
  return (
    <Image
      accessible={false}
      source={hatch}
      resizeMode="repeat"
      style={[StyleSheet.absoluteFill, { tintColor: theme.ink }]}
    />
  );
}

export const LoadGrid = memo(function LoadGrid({
  days,
  month,
  locale,
  w,
  theme,
  today,
  timeZone,
  onOpenDay,
}: Props) {
  const { width } = useWindowDimensions();
  const hours = month ? [] : loadHours(days);
  const closedWeek = !month && !hours.length;
  const columnsWidth = 7 * 44;
  const axis = hours.length ? Math.min(28, Math.max(12, width - columnsWidth)) : 0;
  const margin = Math.min(14, Math.max(0, (width - columnsWidth - axis) / 2));
  const ink = { color: theme.ink };
  const muted = { color: theme.muted };
  const format = (weekday: 'short' | 'long') =>
    new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' });
  const short = format('short');
  const long = format('long');
  const names = days.slice(0, 7).map((d) => long.format(new Date(d.date)));
  const weekdays = days.slice(0, 7).map((d) => short.format(new Date(d.date)).replace('.', ''));
  const showCounts = !month && days[0]!.date < today;
  const windows = month
    ? []
    : bestWindows(days, today, minutes(timeIn(new Date().toISOString(), timeZone)));
  const total = days.reduce((sum, d) => sum + d.visits, 0);
  function dayButton(day: LoadDay, i: number) {
    const { date, percent } = day;
    if (month && !date.startsWith(month.slice(0, 7))) return <View style={s.column} key={date} />;
    const current = date === today;
    const title = dayTitle(date, locale) + (current ? ' · ' + w.today : '');
    const label =
      title + ': ' + weekDayDescription(day, w) + (percent === null ? '' : ' · ' + percent + '%');
    const color = !month || !percent ? theme.ink : percent === 100 ? theme.onFull : theme.onGreen;
    return (
      <Pressable
        key={date}
        testID={'load-day-' + date}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => onOpenDay(date)}
        style={({ pressed }) => [s.column, s.center, pressed && s.pressed]}
      >
        <View
          style={[
            s.center,
            month && [
              s.monthDay,
              { backgroundColor: shade(theme, percent) },
              current && { borderWidth: 2, borderColor: color },
            ],
          ]}
        >
          {month && percent === null && <Stripes theme={theme} />}
          <Text
            style={[
              s.date,
              { color },
              !month && current && { color: theme.card, backgroundColor: theme.ink },
            ]}
          >
            {Number(date.slice(-2))}
          </Text>
          {!month && <Text style={[s.small, muted]}>{weekdays[i]}</Text>}
          {(showCounts || date < today) && (
            <Text testID={'load-visits-' + date} style={[s.count, { color }]}>
              {date < today ? day.visits : ' '}
            </Text>
          )}
        </View>
        {closedWeek && (
          <View style={[s.closedDay, { backgroundColor: theme.empty }]}>
            <Stripes theme={theme} />
          </View>
        )}
      </Pressable>
    );
  }
  return (
    <>
      <View
        testID="load-map"
        style={[s.card, { backgroundColor: theme.card, marginHorizontal: margin }]}
      >
        {month ? (
          <>
            <View style={s.row}>
              {weekdays.map((name, i) => (
                <Text key={i} style={[s.column, s.small, muted]}>
                  {name}
                </Text>
              ))}
            </View>
            {Array.from({ length: days.length / 7 }, (_, i) => (
              <View key={i} style={s.row}>
                {days.slice(i * 7, i * 7 + 7).map(dayButton)}
              </View>
            ))}
          </>
        ) : (
          <>
            <View style={[s.row, { paddingLeft: axis }]}>{days.map(dayButton)}</View>
            {!hours.length && <Text style={[s.small, muted]}>{w.closed}</Text>}
            {hours.map((h) => (
              <View key={h} style={s.row}>
                <Text
                  style={[s.small, muted, { width: axis, fontSize: 11 }, axis < 18 && s.narrowHour]}
                >
                  {h}
                </Text>
                {days.map((day, index) => {
                  const { busy, working } = day.hours[h]!;
                  const description = working
                    ? fill(w.busy, { busy: String(busy), total: String(working) })
                    : w.shut;
                  return (
                    <Pressable
                      key={day.date}
                      testID={'load-' + day.date + '-' + h}
                      accessibilityRole="button"
                      accessibilityLabel={names[index] + ' ' + clock(h * 60) + ', ' + description}
                      onPress={() => onOpenDay(day.date, h)}
                      style={({ pressed }) => [s.column, s.cell, pressed && s.pressed]}
                    >
                      <View
                        style={[
                          s.tile,
                          {
                            backgroundColor: shade(theme, working ? (100 * busy) / working : null),
                          },
                        ]}
                      >
                        {!working && <Stripes theme={theme} />}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
            <View style={[s.row, { paddingLeft: axis }]}>
              {days.map((d) => (
                <Text key={d.date} style={[s.column, s.percent, ink]}>
                  {d.percent === null ? '–' : d.percent + '%'}
                </Text>
              ))}
            </View>
          </>
        )}
        <View style={s.legend}>
          {(['empty', 'low', 'high', 'full', 'shut'] as const).map((key) => (
            <View style={[s.row, { gap: 4 }]} key={key}>
              <View
                style={[s.sample, { backgroundColor: key === 'shut' ? theme.empty : theme[key] }]}
              >
                {key === 'shut' && <Stripes theme={theme} />}
              </View>
              <Text style={[s.small, muted]}>{w[key]}</Text>
            </View>
          ))}
        </View>
      </View>
      {!month && (
        <View style={[s.note, { backgroundColor: theme.card }]}>
          <Text style={[s.body, ink]}>
            <Text style={s.bold}>{w.mostFree}: </Text>
            {windows
              .map((g) => long.format(new Date(g.date)) + ' ' + clock(g.start) + '–' + clock(g.end))
              .join(', ') || w.noSlots}
          </Text>
          <Text style={muted}>{fill(w.total, { n: String(total) })}</Text>
        </View>
      )}
    </>
  );
});

const s = StyleSheet.create({
  card: { borderRadius: 18, paddingVertical: 10, gap: 3 },
  row: { flexDirection: 'row', alignItems: 'center' },
  column: { flex: 1, minWidth: 0 },
  center: { alignItems: 'center', justifyContent: 'center' },
  date: {
    fontWeight: '700',
    fontSize: 14,
    minWidth: 26,
    borderRadius: 14,
    overflow: 'hidden',
    textAlign: 'center',
  },
  small: { fontSize: 12, textAlign: 'center' },
  narrowHour: { fontSize: 9, letterSpacing: -0.75 },
  count: { fontSize: 11, fontWeight: '500', textAlign: 'center' },
  pressed: { opacity: 0.6 },
  cell: { paddingHorizontal: 2 },
  tile: { flex: 1, minHeight: 44, borderRadius: 7, overflow: 'hidden' },
  closedDay: {
    height: 18,
    marginTop: 3,
    alignSelf: 'stretch',
    marginHorizontal: 2,
    borderRadius: 7,
    overflow: 'hidden',
  },
  monthDay: {
    height: 62,
    alignSelf: 'stretch',
    marginHorizontal: 2,
    borderRadius: 9,
    overflow: 'hidden',
  },
  percent: { fontSize: 11, fontWeight: '700', textAlign: 'center' },
  legend: {
    marginTop: 8,
    paddingHorizontal: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  sample: { width: 15, height: 15, borderRadius: 4, overflow: 'hidden' },
  note: { borderRadius: 18, padding: 14, gap: 6, marginHorizontal: 12 },
  body: { fontSize: 15 },
  bold: { fontWeight: '700' },
});
