import { locate } from './location';
import { withNetworkTimeout } from './withNetworkTimeout';

export async function clientLocation(requestPermission: boolean) {
  if (!requestPermission) {
    try {
      const permission = navigator.permissions?.query({ name: 'geolocation' });
      if (!permission || (await withNetworkTimeout(permission))?.state !== 'granted') return null;
    } catch {
      return null;
    }
  }
  return locate();
}
