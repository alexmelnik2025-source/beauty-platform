import { useLargeText } from './useLargeText';
import { memo, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import type { Locale } from '../api';
import type { MarketSelection } from '../shop';
import { Chip, colors, Pressable } from '../ui';
import { marketWords } from './marketWords';
import type { Filters } from './market/catalog';

export type FilterProps = {
  locale: Locale;
  all: string;
  brands: string[];
  salons: Map<string, string>;
  selection: Filters;
  onChange: (selection: Filters) => void;
};

export const MarketFilters = memo(function MarketFilters(props: FilterProps & { list?: boolean }) {
  const { selection, locale, salons, list } = props;
  const large = useLargeText();
  const [open, setOpen] = useState<keyof MarketSelection | null>(null);
  const words = marketWords[locale];
  const options = useMemo(
    () => ({
      brand: props.brands.map((brand) => [brand, brand] as const),
      salon: Array.from(salons),
      price: [
        ['low', words.low],
        ['high', words.high],
      ] as const,
    }),
    [props.brands, salons, words],
  );
  return (
    <View style={list ? {} : { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {(['price', 'brand', 'salon'] as const).map((key) => {
        // Server search can exclude the active brand or salon from every returned card.
        const selected =
          options[key].find(([value]) => value === selection[key])?.[1] ??
          (key === 'brand' ? selection.brand : key === 'salon' ? selection.salonName : undefined);
        if (!options[key].length && !selected) return null;
        const expanded = open === key;
        const control = {
          a11yLabel: selected ? words[key] + ', ' + selected : words[key],
          expanded,
          onPress: () => setOpen(expanded ? null : key),
        };
        return (
          <View key={key} style={{ maxWidth: '100%' }}>
            {list ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={control.a11yLabel}
                aria-expanded={expanded}
                accessibilityState={{ expanded }}
                onPress={control.onPress}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  borderTopWidth: 1,
                  borderColor: colors.line,
                  paddingVertical: 16,
                }}
              >
                <Text style={[{ fontSize: 16 }, large ? { flexGrow: 1 } : { flex: 1 }]}>
                  {words[key]}
                </Text>
                {selected && <Text style={{ flexShrink: 1, color: colors.muted }}>{selected}</Text>}
                <Text style={{ fontSize: 20 }}>{expanded ? '⌄' : '›'}</Text>
              </Pressable>
            ) : (
              <Chip
                {...control}
                compact
                pressed={!!selected || expanded}
                label={(selected ?? words[key]) + ' ⌄'}
              />
            )}
            {list && expanded && choices(key)}
          </View>
        );
      })}
      {!list && open && choices(open)}
    </View>
  );

  function choices(key: keyof MarketSelection) {
    return (
      <View
        style={{
          width: '100%',
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 6,
          paddingVertical: 6,
        }}
      >
        {([['', props.all], ...options[key]] as const).map(([value, label]) => (
          <Chip
            key={value}
            label={label}
            a11yLabel={words[key] + ', ' + label}
            pressed={selection[key] === value}
            onPress={() => {
              props.onChange(
                key === 'salon'
                  ? { ...selection, salon: value, salonName: salons.get(value) }
                  : { ...selection, [key]: value },
              );
              setOpen(null);
            }}
          />
        ))}
      </View>
    );
  }
});
