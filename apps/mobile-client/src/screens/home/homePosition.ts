import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { clientLocation } from '../../clientLocation';

const askedKey = 'beauty.home.locationAsked';
const recentKey = 'beauty.home.places';

async function read(key: string) {
  return Platform.OS === 'web'
    ? globalThis.localStorage?.getItem(key)
    : SecureStore.getItemAsync(key);
}
async function write(key: string, value: string) {
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(key, value);
  else await SecureStore.setItemAsync(key, value);
}

let attempted = false;
let pending: ReturnType<typeof clientLocation> | undefined;
export function homePosition() {
  // Join concurrent mounts and remember the attempt even on denial or timeout.
  pending ??= (async () => {
    const asked = attempted || (await read(askedKey).catch(() => null));
    attempted = true;
    if (!asked) await write(askedKey, '1').catch(() => undefined);
    return clientLocation(!asked);
  })().finally(() => {
    pending = undefined;
  });
  return pending;
}

export async function savedPlaces(): Promise<string[]> {
  try {
    const list: unknown = JSON.parse((await read(recentKey)) ?? '[]');
    if (!Array.isArray(list)) return [];
    const places = list.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean);
    return [...new Set(places)].slice(0, 2);
  } catch {
    return [];
  }
}
export function savePlaces(list: string[]) {
  return write(recentKey, JSON.stringify(list)).catch(() => undefined);
}
