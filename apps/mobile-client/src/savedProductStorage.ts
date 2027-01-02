import { Platform } from 'react-native';

const key = 'beauty.market.saved';
let pending = Promise.resolve();

// Sign-in must observe the last guest write. Sign-out must also wait for a pending
// claim, but never for the network. A claimed list is invisible to guests.
function enqueue<T>(operation: () => Promise<T>) {
  const result = pending.then(operation);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}

async function read(): Promise<unknown> {
  const raw =
    Platform.OS === 'web'
      ? globalThis.localStorage?.getItem(key)
      : await (await import('expo-secure-store')).getItemAsync(key);
  try {
    return JSON.parse(raw ?? 'null');
  } catch {
    return null;
  }
}

async function write(value: unknown) {
  const raw = JSON.stringify(value);
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(key, raw);
  else await (await import('expo-secure-store')).setItemAsync(key, raw);
}

async function clear() {
  if (Platform.OS === 'web') globalThis.localStorage?.removeItem(key);
  else await (await import('expo-secure-store')).deleteItemAsync(key);
}

export const readGuestProducts = () => enqueue(read);
export const saveGuestProducts = (ids: string[]) => enqueue(() => write(ids)).catch(() => {});
// Normally the import has already removed this key. If deletion is unavailable,
// overwrite the remaining list so the next guest cannot read it.
export const clearSavedProducts = () =>
  enqueue(async () => {
    if (await read().catch(() => true)) await clear().catch(() => write([]));
  }).catch(() => {});

export const IMPORT_BATCH = 500;
const validKey = /^(?:catalog-)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
type Claim = { personId: string; importId: string; ids: string[] };

export function claimProducts(personId: string, newId: () => string) {
  return enqueue(async (): Promise<Claim | undefined> => {
    // A locked device or disabled browser storage must not block the remote list.
    const saved = await read().catch(() => null);
    if (!saved) return;
    if (!Array.isArray(saved)) {
      const claim = saved as Partial<Claim>;
      if (
        claim.personId === personId &&
        typeof claim.importId === 'string' &&
        Array.isArray(claim.ids)
      )
        return claim as Claim;
      await clear();
      return;
    }
    const ids = [
      ...new Set(
        saved.flatMap((id) =>
          typeof id === 'string' && validKey.test(id.trim()) ? [id.trim().toLowerCase()] : [],
        ),
      ),
    ];
    if (!ids.length) {
      await clear();
      return;
    }
    const claim = { personId, importId: newId(), ids };
    await write(claim);
    return claim;
  });
}

// A response from a previous session must never clear another person's guest list.
export function finishImport(claim: Claim, newId: () => string) {
  return enqueue(async () => {
    const current = (await read()) as Partial<Claim> | null;
    if (current?.importId !== claim.importId || current.personId !== claim.personId) return;
    const ids = claim.ids.slice(IMPORT_BATCH);
    if (!ids.length) {
      await clear();
      return;
    }
    const next = { ...claim, ids, importId: newId() };
    await write(next);
    return next;
  });
}
