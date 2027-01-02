import { useLargeText } from '../useLargeText';
import { useRef, useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import type { Locale } from '../../api';
import { emptyMarketSelection } from '../../shop';
import { fill, type Dictionary } from '../../i18n';
import { Button, colors, Heading, switchTouchTarget } from '../../ui';
import { marketWords, productCount } from '../marketWords';
import { priceSelection, type priceRange, type Filters } from './catalog';
import { PriceRange } from './PriceRange';
import { switchPaint } from '../../theme';

export function FilterScreen(props: {
  locale: Locale;
  selection: Filters;
  onChange: (filters: Filters) => void;
  t: Dictionary;
  range: ReturnType<typeof priceRange>;
  count: (filters: Filters) => number;
  onBack: () => void;
}) {
  const large = useLargeText();
  const { t, locale, range: limits } = props;
  const range =
    limits?.currency &&
    Number.isSafeInteger(limits.min) &&
    Number.isSafeInteger(limits.max) &&
    limits.min >= 0 &&
    limits.min < limits.max
      ? limits
      : undefined;
  const closed = useRef(false);
  const close = (action: () => void) => {
    if (closed.current) return;
    closed.current = true;
    action();
  };
  const words = marketWords[locale];
  const [selection, setDraft] = useState(props.selection);
  const draft = priceSelection(selection, range);
  const count = props.count(draft);
  return (
    <View style={{ flex: 1, backgroundColor: colors.card, padding: 16 }}>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <Button
          label="‹"
          a11yLabel={t.salon.back}
          kind="link"
          onPress={() => close(props.onBack)}
        />
        <Button
          label={t.catalog.clearLanguages}
          kind="link"
          onPress={() => setDraft(emptyMarketSelection)}
        />
      </View>
      <ScrollView contentContainerStyle={{ gap: 18, paddingVertical: 12 }}>
        <Heading>{words.filters}</Heading>
        <View
          style={{
            flexDirection: large ? 'column' : 'row',
            alignItems: large ? 'flex-start' : 'center',
            gap: 8,
          }}
        >
          <Text
            style={[{ color: colors.plain, maxWidth: '100%', fontSize: 16 }, !large && { flex: 1 }]}
          >
            {words.available}
          </Text>
          <Switch
            accessibilityLabel={words.available}
            style={switchTouchTarget}
            trackColor={{ true: colors.ink, false: colors.line }}
            thumbColor={colors.card}
            {...switchPaint(colors, !!draft.available)}
            value={!!draft.available}
            onValueChange={(available) => setDraft({ ...draft, available })}
          />
        </View>
        {range && (
          <View style={{ gap: 6 }}>
            <Text style={{ color: colors.plain, fontSize: 16 }}>{words.price}</Text>
            <PriceRange
              range={range}
              locale={locale}
              selection={draft}
              reversed={
                draft.max != null &&
                selection.min != null &&
                selection.max != null &&
                selection.min > selection.max
              }
              onChange={setDraft}
            />
          </View>
        )}
      </ScrollView>
      <Button
        label={count ? fill(words.show, { count: productCount(locale, count) }) : words.apply}
        onPress={() => close(() => props.onChange(draft))}
      />
    </View>
  );
}
