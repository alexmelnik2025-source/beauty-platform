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

let prompt: ReturnType<typeof requestForegroundPermissionsAsync> | undefined;

function requestOnce() {
  prompt ??= withNetworkTimeout(requestForegroundPermissionsAsync()).finally(() => {
    prompt = undefined;
  });
  return prompt;
}

export async function clientLocation(requestPermission: boolean) {
  try {
    const permission = requestPermission
      ? await requestOnce()
      : await withNetworkTimeout(getForegroundPermissionsAsync());
    return permission.granted === true ? locate(provider) : null;
  } catch {
    return null;
  }
}
