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
  const [results, setResults] = useState(new Map<string, DirectorySalon[]>());
  // A null controller marks a completed search that still covers the same salons.
  const tracked = useRef(new Map<string, AbortController | null>());
  // Order and distance changes don't change the searches. Branches may share a name.
  const searches = useMemo(() => {
    const known = new Set([...recommended, ...nearby].map((s) => s.slug));
    const branches = new Map<string, string[]>();
    for (const { name, slug } of recent) {
      if (known.has(slug)) continue;
      const slugs = branches.get(name) ?? [];
      slugs.push(slug);
      branches.set(name, slugs);
    }
    // A replacement with the same name needs a fresh result, even after an empty search.
    const queries = new Map<string, string>();
    for (const [name, slugs] of branches) {
      queries.set(JSON.stringify([name, slugs.sort()]), name);
    }
    return queries;
  }, [recent, recommended, nearby]);

  useEffect(() => {
    setResults((old) => (old.size ? new Map() : old));
    const requests = tracked.current;
    return () => {
      for (const controller of requests.values()) controller?.abort();
      requests.clear();
    };
  }, [api, locale, ready]);

  useEffect(() => {
    if (!ready) return;
    // A nearby result may cover one branch while another search is still running.
    const requests = tracked.current;
    let removed = false;
    for (const [id, controller] of requests) {
      if (searches.has(id)) continue;
      controller?.abort();
      removed = true;
      requests.delete(id);
    }
    if (removed)
      setResults((old) => {
        return new Map([...old].filter(([id]) => searches.has(id)));
      });
    // A slow search must not hold back the other cards.
    for (const [id, name] of searches) {
      if (requests.has(id)) continue;
      const { controller, result } = search(api, locale, name);
      requests.set(id, controller);
      void result.then((items) => {
        if (requests.get(id) !== controller) return;
        requests.set(id, null);
        setResults((old) => new Map(old).set(id, items));
      });
    }
  }, [api, locale, ready, searches]);
  return useMemo(() => {
    const details = new Map<string, DirectorySalon[]>();
    if (ready) {
      for (const [id, name] of searches) {
        const items = results.get(id);
        if (items) details.set(name, items);
      }
    }
    return details;
  }, [ready, searches, results]);
}
