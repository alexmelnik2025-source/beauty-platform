import {
  Accuracy,
  getCurrentPositionAsync,
  getForegroundPermissionsAsync,
  requestForegroundPermissionsAsync,
} from 'expo-location';
import { locate, type Place } from './location';

const provider = {
  getCurrentPosition(ok: (position: { coords: Place }) => void, fail: (error: unknown) => void) {
    void getCurrentPositionAsync({ accuracy: Accuracy.Balanced }).then(ok, fail);
  },
};

export async function clientLocation(requestPermission: boolean) {
  try {
    const permission = requestPermission
      ? await requestForegroundPermissionsAsync()
      : await getForegroundPermissionsAsync();
    return permission.granted ? locate(provider) : null;
  } catch {
    return null;
  }
}
