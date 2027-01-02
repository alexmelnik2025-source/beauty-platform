import { memo, useMemo, useState, type ReactNode } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { Locale } from '../api';
import { DICTIONARIES } from '../i18n';
import type { MarketSelection } from '../shop';
import { Chip, colors } from '../ui';
import { marketWords } from './marketWords';
import type { Filters } from './market/catalog';
import { themedStyles, useTheme } from '../theme';

// More brands than this get a search field above them.
const searchableFrom = 9;

type FilterProps = {
  locale: Locale;
  all: string;
  brands: string[];
  salons: Map<string, string>;
  selection: Filters;
  onChange: (selection: Filters) => void;
  /** Buttons at the end of the row, before the open choice. */
  children?: ReactNode;
};

export const MarketFilters = memo(function MarketFilters(props: FilterProps) {
  useTheme();
  const { selection, locale, salons } = props;
  const [open, setOpen] = useState<keyof MarketSelection | null>(null);
  const [search, setSearch] = useState('');
  const words = marketWords[locale];
  const names = { price: words.sort, brand: words.brand, salon: words.salon };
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
  const toggle = (key: keyof MarketSelection | null) => {
    setOpen(key);
    setSearch('');
  };
  return (
    <View style={styles.row}>
      {(['price', 'brand', 'salon'] as const).map((key) => {
        // Server search can exclude the active brand or salon from every returned card.
        const selected = selectedLabel(key);
        // One option is no choice, but a filter that is on must stay visible and removable.
        if (options[key].length < 2 && !selected) return null;
        const expanded = open === key;
        return (
          <View key={key} style={{ maxWidth: '100%' }}>
            <Chip
              a11yLabel={selected ? names[key] + ', ' + selected : names[key]}
              expanded={expanded}
              onPress={() => toggle(expanded ? null : key)}
              pressed={!!selected || expanded}
              label={(selected || names[key]) + ' ⌄'}
            />
          </View>
        );
      })}
      {props.children}
      {open && (options[open].length > 1 || selectedLabel(open)) && choices(open)}
    </View>
  );

  function selectedLabel(key: keyof MarketSelection) {
    return (
      options[key].find(([value]) => value === selection[key])?.[1] ||
      (key === 'brand'
        ? selection.brand
        : key === 'salon'
          ? selection.salonName || selection.salon
          : '')
    );
  }

  function choices(key: keyof MarketSelection) {
    const searchable = key === 'brand' && options.brand.length >= searchableFrom;
    const text = searchable ? search.trim().toLocaleLowerCase(locale) : '';
    const found = options[key].filter(([, label]) =>
      label.toLocaleLowerCase(locale).includes(text),
    );
    const all = key === 'price' ? words.defaultOrder : props.all;
    return (
      <View style={styles.choices}>
        {searchable && (
          <TextInput
            accessibilityLabel={words.findBrand}
            placeholder={words.findBrand}
            placeholderTextColor={colors.muted}
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            inputMode="search"
            style={styles.search}
          />
        )}
        {text.length > 0 && found.length === 0 && (
          <Text role="status" accessibilityLiveRegion="polite" style={styles.noMatch}>
            {DICTIONARIES[locale].shop.noMatch}
          </Text>
        )}
        {([['', all], ...found] as const).map(([value, label]) => (
          <Chip
            key={value}
            label={label}
            a11yLabel={names[key] + ', ' + label}
            pressed={selection[key] === value}
            onPress={() => {
              props.onChange(
                key === 'salon'
                  ? { ...selection, salon: value, salonName: salons.get(value) }
                  : { ...selection, [key]: value },
              );
              toggle(null);
            }}
          />
        ))}
      </View>
    );
  }
});

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choices: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 6 },
  noMatch: { width: '100%', color: colors.muted },
  search: {
    width: '100%',
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: 12,
    borderColor: colors.field,
    fontSize: 16,
    color: colors.ink,
  },
}));
