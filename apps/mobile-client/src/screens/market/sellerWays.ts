import { useEffect, useState } from 'react';
import type { Locale, ShopOffer } from '../../api';
import { parseInstant } from '../../format';
import { deliveryFee } from '../../shop';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { adjacentOffer } from './catalog';

export type SellerOrder = 'cheapest' | 'fastest' | 'nearest';

/** One way to buy from one seller, with everything it costs. */
export type SellerWay = {
  key: string;
  offer: ShopOffer;
  courier: boolean;
  fee: number;
  total: number;
};

/** Collecting costs nothing more, the courier does: each is a line of its own. */
export function sellerWays(offers: ShopOffer[]): SellerWay[] {
  return offers.flatMap((offer) => {
    const ships = !!offer.fulfillment?.includes('shipping') && offer.shippingPriceGrosze != null;
    const pickup = offer.fulfillment?.includes('pickup_at_salon') || !ships;
    return [false, true].flatMap((courier) => {
      if (courier ? !ships : !pickup) return [];
      const fee = courier ? deliveryFee(offer) : 0;
      const key = offer.productId + (courier ? '-courier' : '');
      return [{ key, offer, courier, fee, total: offer.priceGrosze + fee }];
    });
  });
}

/**
 * What can be bought leads in every order. A courier's day is not known to us, so those lines
 * follow the salons with a known pickup time or distance. Equal lines go by the sum to pay.
 */
export function sortWays(ways: SellerWay[], rank?: (way: SellerWay) => number | undefined) {
  const place = (way: SellerWay) => (way.courier ? Infinity : (rank?.(way) ?? Infinity));
  const compare = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
  return [...ways].sort(
    (a, b) =>
      Number(b.offer.available) - Number(a.offer.available) ||
      (rank ? compare(place(a), place(b)) : 0) ||
      a.offer.currency.localeCompare(b.offer.currency) ||
      a.total - b.total,
  );
}

/** The next line for the arrow keys, in the order shown, past the sold out ones. */
export function adjacentWay(ways: SellerWay[], key: string, direction: 1 | -1) {
  const lines = ways.map((way) => ({ ...way.offer, productId: way.key }));
  const next = adjacentOffer(lines, key, direction)?.productId;
  return ways.find((way) => way.key === next);
}

/** The first hour each salon hands orders over, with its words: "dziś, 16:30". */
export type PickupStarts = Map<string, { at: string; label: string }>;

// A card with more sellers than this reads the cheapest ones; the others keep their place by price.
const readAtMost = 20;

export function usePickupStarts(slugs: string[], locale: Locale, enabled: boolean) {
  const key = JSON.stringify([...new Set(slugs)].slice(0, readAtMost));
  const [result, setResult] = useState<{ key: string; starts?: PickupStarts }>({ key: '' });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const starts: PickupStarts = new Map();
    setResult({ key: '' });
    // The order requests bring the phone's storage with them; a product is shown without it.
    const schedules = Promise.all([import('../pickupOrder'), import('./BasketFooter')]);
    void Promise.all(
      (JSON.parse(key) as string[]).map(async (slug) => {
        try {
          const [{ pickupSchedule }, { pickupMoment }] = await schedules;
          const { days, timezone } = await withNetworkTimeout(pickupSchedule(slug, signal));
          const at = days[0]?.slots[0]?.pickupAt;
          if (at) starts.set(slug, { at, label: pickupMoment(at, timezone, locale) });
        } catch {
          // This salon goes after the ones whose hours are known.
        }
      }),
    ).then(() => !signal.aborted && setResult({ key, starts }));
    return () => controller.abort();
  }, [key, locale, enabled]);
  const starts = enabled && result.key === key ? result.starts : undefined;
  return { starts, reading: enabled && !starts };
}

export function startOf(starts: PickupStarts | undefined, way: SellerWay) {
  const start = starts?.get(way.offer.salon.slug);
  return start && parseInstant(start.at);
}
