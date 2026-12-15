import { useState } from 'react';
import { View } from 'react-native';
import type { Locale } from '../api';
import { Button, Chip } from '../ui';
import { marketWords } from './marketWords';

type Filter = 'brand' | 'salon' | 'price';
export type MarketSelection = Record<Filter, string>;
export const emptyMarketSelection: MarketSelection = { brand: '', salon: '', price: '' };

export function MarketFilters(props: {
  locale: Locale;
  all: string;
  brands: string[];
  salons: Map<string, string>;
  selection: MarketSelection;
  onChange: (selection: MarketSelection) => void;
}) {
  const { selection, locale, salons } = props;
  const [open, setOpen] = useState<Filter | null>(null);
  const words = marketWords[locale];
  const options = {
    brand: props.brands.map((brand) => [brand, brand] as const),
    salon: Array.from(salons),
    price: [
      ['low', words.low],
      ['high', words.high],
    ] as const,
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {(['brand', 'salon', 'price'] as const).map(
          (key) =>
            options[key].length > 0 && (
              <Button
                key={key}
                kind="secondary"
                label={options[key].find(([value]) => value === selection[key])?.[1] ?? words[key]}
                expanded={open === key}
                onPress={() => setOpen(open === key ? null : key)}
              />
            ),
        )}
      </View>
      {open && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {([['', props.all], ...options[open]] as const).map(([value, label]) => (
            <Chip
              key={value}
              label={label}
              pressed={selection[open] === value}
              onPress={() => {
                props.onChange({ ...selection, [open]: value });
                setOpen(null);
              }}
            />
          ))}
        </View>
      )}
    </View>
  );
}
