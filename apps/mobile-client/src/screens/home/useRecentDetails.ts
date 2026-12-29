import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClientApi, DirectorySalon, Locale } from '../../api';
import type { RecentSalon } from '../../recent';
import { withNetworkTimeout } from '../../withNetworkTimeout';

function search(api: ClientApi, locale: Locale, q: string) {
  const controller = new AbortController();
  async function load() {
    try {
      const { items } = await withNetworkTimeout(
        api.directory({ q }, { locale, signal: controller.signal }),
      );
      return Array.isArray(items)
        ? items.filter((salon) => typeof salon?.slug === 'string' && salon.slug.trim())
        : [];
    } catch {
      controller.abort();
      return [];
    }
  }
  return { controller, result: load() };
}

export function useRecentDetails(
  api: ClientApi,
  locale: Locale,
  ready: boolean,
  recent: RecentSalon[],
  recommended: DirectorySalon[],
  nearby: DirectorySalon[],
) {
  const [details, setDetails] = useState(new Map<string, DirectorySalon[]>());
  const pending = useRef(new Map<string, ReturnType<typeof search>>());
  // Order and distance changes don't change the searches. Branches may share a name.
  const key = useMemo(() => {
    const known = new Set([...recommended, ...nearby].map((s) => s.slug));
    const names = recent.filter((s) => !known.has(s.slug)).map((s) => s.name);
    return JSON.stringify([...new Set(names)].sort());
  }, [recent, recommended, nearby]);

  useEffect(() => {
    setDetails((old) => (old.size ? new Map() : old));
    const requests = pending.current;
    return () => {
      for (const request of requests.values()) request.controller.abort();
      requests.clear();
    };
  }, [api, locale, ready]);

  useEffect(() => {
    if (!ready) return;
    const names: string[] = JSON.parse(key);
    // A nearby result may cover one branch while another search is still running.
    const requests = pending.current;
    for (const [name, request] of requests) {
      if (names.includes(name)) continue;
      request.controller.abort();
      requests.delete(name);
    }
    setDetails((old) => {
      const kept = new Map([...old].filter(([name]) => names.includes(name)));
      return kept.size === old.size ? old : kept;
    });
    // A slow search must not hold back the other cards.
    for (const name of names) {
      if (requests.has(name)) continue;
      const request = search(api, locale, name);
      requests.set(name, request);
      void request.result.then((items) => {
        if (requests.get(name) !== request) return;
        requests.delete(name);
        setDetails((old) => new Map(old).set(name, items));
      });
    }
  }, [api, locale, ready, key]);
  return details;
}
