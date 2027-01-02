// Length prefixes keep IDs containing separators in distinct namespaces.
export function draftKey(...ids: string[]) {
  return 'beauty.business.drafts.v1.' + ids.map((id) => `${id.length}-${id}`).join('.');
}

/** Membership may have ended while the app was closed. Only use a complete, authenticated list. */
export function clearMissingWebDrafts(prefix: string, allowed: string[]) {
  try {
    const storage = globalThis.localStorage;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith(prefix) && !allowed.some((scope) => key.startsWith(scope + '.'))) {
        storage.removeItem(key);
      }
    }
  } catch {
    // Storage can be disabled in private browsing.
  }
}
