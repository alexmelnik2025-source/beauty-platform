import { useLargeText } from '../useLargeText';
import { useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import type { Locale } from '../../api';
import { emptyMarketSelection } from '../../shop';
import { fill, type Dictionary } from '../../i18n';
import { Button, colors, Heading, switchTouchTarget } from '../../ui';
import { marketWords, productCount } from '../marketWords';
import { priceSelection, type priceRange, type Filters } from './catalog';
import { PriceRange } from './PriceRange';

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
  const { t, locale, range } = props;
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
        <Button label="‹" a11yLabel={t.salon.back} kind="link" onPress={props.onBack} />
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
          <Text style={[{ maxWidth: '100%', fontSize: 16 }, !large && { flex: 1 }]}>
            {words.available}
          </Text>
          <Switch
            accessibilityLabel={words.available}
            style={switchTouchTarget}
            trackColor={{ true: colors.ink, false: colors.line }}
            thumbColor={colors.card}
            value={!!draft.available}
            onValueChange={(available) => setDraft({ ...draft, available })}
          />
        </View>
        {range && (
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 16 }}>{words.price}</Text>
            <PriceRange range={range} locale={locale} selection={draft} onChange={setDraft} />
          </View>
        )}
      </ScrollView>
      <Button
        label={count ? fill(words.show, { count: productCount(locale, count) }) : words.apply}
        onPress={() => props.onChange(draft)}
      />
    </View>
  );
}
