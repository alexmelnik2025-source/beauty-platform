import { useEffect, useState } from 'react';
import type { DirectorySalon, Locale } from '../api';
import { clientLocation } from '../clientLocation';
import { distanceKm, hasCoordinates } from '../location';
import { shortDistance } from '../offers';

/**
 * "2,1 km" to the salon, counted on the phone: the client's place is not sent anywhere. Only when
 * the client already allowed the app to know it — the page asks for nothing.
 */
export function useSalonDistance(salon: DirectorySalon | null, locale: Locale): string | null {
  const [km, setKm] = useState<number | null>(null);
  useEffect(() => {
    setKm(null);
    if (!salon || !hasCoordinates(salon)) return;
    let live = true;
    void clientLocation(false)
      .then((place) => {
        if (live && place) setKm(distanceKm(place, salon));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [salon]);
  return salon && km !== null ? shortDistance(km, locale, salon.timezone) : null;
}
