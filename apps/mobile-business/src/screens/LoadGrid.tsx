import { clockText, hourText, intlLocale, twelveHours } from '../american';
import { serverNow } from '../serverClock';
import { colors, loadThemes } from '../colors';

import { memo } from 'react';
import { Image, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { Locale } from '../api';
import { bestWindows, loadHours, type LoadDay } from '../calendarLoad';
import { clock, minutes } from '../calendarTouch';
import { dayTitle, columnWeekday, timeIn } from '../day';
import { fill, type Dictionary } from '../i18n';
import { Pressable } from '../ui';
import { weekDayDescription } from '../week';

type Theme = typeof loadThemes.light;
type Words = Dictionary['week'];
type Props = {
  large: boolean;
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
  large: largeHeader,
  timeZone,
  onOpenDay,
}: Props) {
  const { width, fontScale } = useWindowDimensions();
  const firstDay = days[0];
  if (!firstDay) return null;
  const large = largeHeader || fontScale >= 2;
  const hours = month ? [] : loadHours(days);
  const closedWeek = !month && !hours.length;
  const columnsWidth = 7 * 44;
  const split = large && width < 620;
  const axis = hours.length ? (large ? 40 : Math.min(28, Math.max(12, width - columnsWidth))) : 0;
  const margin = large ? 6 : Math.min(14, Math.max(0, (width - columnsWidth - axis) / 2));
  const ink = { color: theme.ink };
  const muted = { color: theme.muted };
  const format = (weekday: 'short' | 'long') =>
    new Intl.DateTimeFormat(intlLocale(locale), { weekday, timeZone: 'UTC' });
  const short = format('short');
  const long = format('long');
  const names = days.slice(0, 7).map((d) => long.format(new Date(d.date)));
  const weekdays = days
    .slice(0, 7)
    .map((d) => columnWeekday(short.format(new Date(d.date)).replace('.', ''), locale));
  const showCounts = !month && firstDay.date < today;
  const windows = month
    ? []
    : bestWindows(days, today, minutes(timeIn(new Date(serverNow()).toISOString(), timeZone)));
  const total = days.reduce((sum, d) => sum + d.visits, 0);
  function dayButton(day: LoadDay, i: number) {
    const { date, percent } = day;
    if (month && !date.startsWith(month.slice(0, 7)))
      return split ? null : <View style={s.column} key={date} />;
    const current = date === today;
    const title = dayTitle(date, locale) + (current ? ' · ' + w.today : '');
    const label =
      title + ': ' + weekDayDescription(day, w) + (percent === null ? '' : ' · ' + percent + '%');
    const color = month && percent === 100 ? theme.onFull : theme.ink;
    return (
      <Pressable
        key={date}
        testID={'load-day-' + date}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => onOpenDay(date)}
        style={({ pressed }) => [
          s.column,
          s.center,
          split && month && { flex: 0, flexBasis: '33.33%' },
          pressed && s.pressed,
        ]}
      >
        <View
          style={[
            s.center,
            month && [
              s.monthDay,
              { backgroundColor: shade(theme, percent) },
              current && { borderWidth: 2, borderColor: theme.ink },
            ],
          ]}
        >
          {month && percent === null && <Stripes theme={theme} />}
          <Text
            style={[
              s.date,
              { color },
              !month && current && { color: theme.onToday, backgroundColor: theme.today },
            ]}
          >
            {Number(date.slice(-2))}
          </Text>
          {(!month || split) && (
            <Text style={[s.small, { color: month ? color : theme.muted }]}>{weekdays[i % 7]}</Text>
          )}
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
        {month && split ? (
          <View style={[s.row, { flexWrap: 'wrap', rowGap: 4 }]}>{days.map(dayButton)}</View>
        ) : month ? (
          <>
            <View style={s.row}>
              {Array.from({ length: 7 }, (_, i) => (
                <Text key={i} style={[s.column, s.small, muted]}>
                  {weekdays[i]}
                </Text>
              ))}
            </View>
            {Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => (
              <View key={i} style={s.row}>
                {Array.from({ length: 7 }, (_, j) => {
                  const day = days[i * 7 + j];
                  return day ? dayButton(day, j) : <View style={s.column} key={j} />;
                })}
              </View>
            ))}
          </>
        ) : (
          (split ? [0, 3, 5] : [0]).map((start) => {
            const group = split ? days.slice(start, start + (start === 0 ? 3 : 2)) : days;
            if (!group.length) return null;
            return (
              <View key={start} style={{ gap: 3 }}>
                <View style={[s.row, { paddingLeft: axis }]}>
                  {group.map((day, i) => dayButton(day, start + i))}
                </View>
                {!start && !hours.length && <Text style={[s.small, muted]}>{w.closed}</Text>}
                {hours.map((h) => (
                  <View key={h} style={s.row}>
                    <Text
                      style={[
                        { color: colors.text },
                        s.small,
                        muted,
                        { width: axis, fontSize: 11 },
                        axis < 18 && s.narrowHour,
                      ]}
                    >
                      {axis < 28 && twelveHours() ? h % 12 || 12 : hourText(h, String(h))}
                    </Text>
                    {group.map((day, index) => {
                      const { busy, working } = day.hours[h]!;
                      const description = working
                        ? fill(w.busy, { busy: String(busy), total: String(working) })
                        : w.shut;
                      return (
                        <Pressable
                          key={day.date}
                          testID={'load-' + day.date + '-' + h}
                          accessibilityRole="button"
                          accessibilityLabel={
                            names[start + index] +
                            ' ' +
                            clockText(clock(h * 60)) +
                            ', ' +
                            description
                          }
                          onPress={() => onOpenDay(day.date, h)}
                          style={({ pressed }) => [s.column, s.cell, pressed && s.pressed]}
                        >
                          <View
                            style={[
                              s.tile,
                              {
                                backgroundColor: shade(
                                  theme,
                                  working ? (100 * busy) / working : null,
                                ),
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
                  {group.map((d) => (
                    <Text key={d.date} style={[s.column, s.percent, ink]}>
                      {d.percent === null ? '–' : d.percent + '%'}
                    </Text>
                  ))}
                </View>
              </View>
            );
          })
        )}
        <View style={s.legend}>
          {(['empty', 'low', 'high', 'full', 'shut'] as const).map((key) => (
            <View style={[s.row, { gap: 4, maxWidth: '100%' }]} key={key}>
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
              .map(
                (g) =>
                  long.format(new Date(g.date)) +
                  ' ' +
                  clockText(clock(g.start) + '–' + clock(g.end)),
              )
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
  small: { flexShrink: 1, fontSize: 12, textAlign: 'center' },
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
    minHeight: 62,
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
