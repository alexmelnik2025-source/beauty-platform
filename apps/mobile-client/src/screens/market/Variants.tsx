import { useState } from 'react';
import { View } from 'react-native';
import type { ShopOffer } from '../../api';

import { Chip, colors, Pressable } from '../../ui';
import { ProductPhoto } from './ProductCard';

export function Sizes({
  offers,
  current,
  choose,
  disabled = false,
  soldOut,
}: {
  offers: ShopOffer[];
  current?: ShopOffer;
  choose: (id: string) => void;
  disabled?: boolean;
  soldOut: string;
}) {
  if (!offers.some((o) => o.variantLabel?.trim())) return null;
  const options = new Map<string, ShopOffer>();
  for (const o of offers) {
    const key = o.variantLabel?.trim() || o.salon.name;
    const previous = options.get(key);
    if (
      !previous ||
      (!previous.available && o.available) ||
      (o.productId === current?.productId && (o.available || !previous.available)) ||
      (o.available &&
        o.salon.slug === current?.salon.slug &&
        previous.salon.slug !== current.salon.slug)
    )
      options.set(key, o);
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {Array.from(options, ([label, o]) => (
        <Chip
          key={label}
          label={o.available ? label : label + ' · ' + soldOut}
          pressed={current?.productId === o.productId}
          disabled={disabled || !o.available}
          onPress={() => choose(o.productId)}
        />
      ))}
    </View>
  );
}

export function Gallery({
  ids,
  name,
  initial,
}: {
  ids: string[];
  name: string;
  initial: string | null;
}) {
  const [id, select] = useState(initial);
  if (ids.length < 2) return null;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ height: 210 }}>
        <ProductPhoto id={id} name={name} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {ids.map((photo, i) => (
          <Pressable
            key={photo}
            accessibilityRole="button"
            accessibilityLabel={name + ' ' + (i + 1) + ' / ' + ids.length}
            accessibilityState={{ selected: photo === id }}
            style={{
              width: 50,
              height: 50,
              borderWidth: 1,
              borderRadius: 8,
              borderColor: photo === id ? colors.ink : colors.line,
              overflow: 'hidden',
            }}
            onPress={() => select(photo)}
          >
            <ProductPhoto id={photo} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}
