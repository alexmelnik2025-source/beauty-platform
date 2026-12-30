import type { ClientApi, Locale } from '../../api';
import { withNetworkTimeout } from '../../withNetworkTimeout';

type Read = { controller: AbortController; users: number; line: Promise<string> };
const pending = new WeakMap<ClientApi, Map<string, Read>>();

export function readAddress(
  api: ClientApi,
  locale: Locale,
  slug: string,
  show: (line: string) => void,
) {
  const reads = pending.get(api) ?? new Map<string, Read>();
  pending.set(api, reads);
  const key = locale + ':' + slug;
  let read = reads.get(key);
  if (!read) {
    const controller = new AbortController();
    const line = withNetworkTimeout(api.salon(slug, { locale, signal: controller.signal }))
      .then((s) =>
        [s.addressLine, s.city]
          .map((part) => (typeof part === 'string' ? part.trim() : ''))
          .filter(Boolean)
          .join(', '),
      )
      .finally(() => {
        if (reads.get(key)?.controller === controller) reads.delete(key);
        controller.abort();
      });
    read = { controller, users: 0, line };
    reads.set(key, read);
  }
  read.users++;
  let live = true;
  void read.line.then(
    (line) => {
      if (live) show(line);
    },
    () => {},
  );
  return () => {
    live = false;
    read.users--;
    // A size switch can remount the same salon in this commit.
    queueMicrotask(() => {
      if (!read.users && reads.get(key) === read) {
        reads.delete(key);
        read.controller.abort();
      }
    });
  };
}
