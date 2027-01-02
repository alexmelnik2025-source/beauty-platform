import * as SecureStore from 'expo-secure-store';

export function readGuestData(key: string) {
  return SecureStore.getItemAsync(key);
}

export function writeGuestData(key: string, value: string | null) {
  return value === null ? SecureStore.deleteItemAsync(key) : SecureStore.setItemAsync(key, value);
}
