import {
  Accuracy,
  getCurrentPositionAsync,
  getForegroundPermissionsAsync,
  requestForegroundPermissionsAsync,
} from 'expo-location';
import { locate, type Place } from './location';
import { withNetworkTimeout } from './withNetworkTimeout';

const provider = {
  getCurrentPosition(ok: (position: { coords: Place }) => void, fail: (error: unknown) => void) {
    void getCurrentPositionAsync({ accuracy: Accuracy.Balanced }).then(ok, fail);
  },
};

function sharePermission(read: typeof getForegroundPermissionsAsync) {
  let pending: ReturnType<typeof read> | undefined;
  return () => {
    pending ??= withNetworkTimeout(read()).finally(() => {
      pending = undefined;
    });
    return pending;
  };
}

const requestOnce = sharePermission(requestForegroundPermissionsAsync);
const checkOnce = sharePermission(getForegroundPermissionsAsync);

export async function clientLocation(requestPermission: boolean) {
  try {
    const permission = requestPermission ? await requestOnce() : await checkOnce();
    return permission.granted === true ? locate(provider) : null;
  } catch {
    return null;
  }
}
