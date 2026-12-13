import { locate } from './location';

export async function clientLocation(requestPermission: boolean) {
  if (!requestPermission) {
    try {
      if ((await navigator.permissions?.query({ name: 'geolocation' }))?.state !== 'granted')
        return null;
    } catch {
      return null;
    }
  }
  return locate();
}
