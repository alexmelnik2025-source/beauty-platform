import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { TokenStore } from './api';

const KEY = 'beauty.business.refreshToken';

// Refresh tokens use the URL-safe alphabet. A damaged entry starts a signed-out session.
function savedToken(value: string | null | undefined): string | null {
  return value && !/[^A-Za-z0-9_-]/.test(value) ? value : null;
}

/**
 * The refresh token: in the iPhone Keychain / Android Keystore. The web preview (used by the
 * e2e test for screenshots) has no Keychain, so it keeps the token in the browser instead.
 */
export const tokenStore: TokenStore =
  Platform.OS === 'web'
    ? {
        async get() {
          try {
            return savedToken(globalThis.localStorage?.getItem(KEY));
          } catch {
            return null;
          }
        },
        async set(value) {
          try {
            if (value) globalThis.localStorage?.setItem(KEY, value);
            else globalThis.localStorage?.removeItem(KEY);
          } catch {
            // Private mode: the person signs in again next time.
          }
        },
      }
    : {
        get: async () => savedToken(await SecureStore.getItemAsync(KEY)),
        set: (value) =>
          value ? SecureStore.setItemAsync(KEY, value) : SecureStore.deleteItemAsync(KEY),
      };
