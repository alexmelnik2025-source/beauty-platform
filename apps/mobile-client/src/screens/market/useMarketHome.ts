import { useEffect, useState } from 'react';
import type { ClientApi, MarketHome } from '../../api';
import { clientLocation } from '../../clientLocation';
import { withNetworkTimeout } from '../../withNetworkTimeout';

// The catalogue does not wait longer than this for the blocks above it.
const WAIT_MS = 2_500;

/** The Market home of this person: what the server has for them, and nothing for what it has not. */
export function useMarketHome(
  api: ClientApi,
  {
    country,
    city,
    signedIn,
    active,
  }: { country?: string; city?: string; signedIn: boolean; active: boolean },
) {
  const [near, setNear] = useState<{ latitude: number; longitude: number } | null>();
  const [locating, setLocating] = useState(false);
  const [refused, setRefused] = useState(false);
  const place = near ? `${near.latitude.toFixed(3)},${near.longitude.toFixed(3)}` : '';
  // A position found later refreshes the blocks in place; another person or country hides them.
  const key = JSON.stringify([api.sessionId, signedIn, country]);
  const [read, setRead] = useState<{ key: string; home?: MarketHome }>();
  const [waited, setWaited] = useState('');

  // Only with a permission given before: the Market itself never asks without a tap.
  useEffect(() => {
    let live = true;
    void clientLocation(false).then(
      (found) => live && setNear((old) => old ?? found),
      () => live && setNear((old) => old ?? null),
    );
    // A slow phone gets what does not depend on the place meanwhile.
    const timer = setTimeout(() => setNear((old) => old ?? null), WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  // A guest nobody knows the place of has no block to read.
  const wanted = active && near !== undefined && (signedIn || !!place || !!city);
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const { signal } = controller;
    const finish = (home?: MarketHome) => !signal.aborted && setRead({ key, home });
    void (async () => {
      try {
        finish(
          await withNetworkTimeout(
            api.marketHome({ country, near: place, city: place ? undefined : city }, signal),
          ),
        );
      } catch {
        // Without its blocks the home shows the catalogue, which has its own message and retry.
        setRead((old) => (signal.aborted || old?.key === key ? old : { key }));
      }
    })();
    return () => controller.abort();
  }, [api, key, wanted, country, city, place]);
  const waiting =
    active && (near === undefined ? signedIn : wanted) && read?.key !== key && waited !== key;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setWaited(key), WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting, key]);

  return {
    home: read?.key === key ? read.home : undefined,
    waiting,
    /** Nobody has said where "near" is: the buyer may, with one tap. */
    askNear:
      near === null && !city
        ? () => {
            setLocating(true);
            void clientLocation(true)
              .catch(() => null)
              .then((found) => {
                setLocating(false);
                setRefused(!found);
                if (found) setNear(found);
              });
          }
        : undefined,
    locating,
    refused,
  };
}
