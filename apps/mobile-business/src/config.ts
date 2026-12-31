import { Platform } from 'react-native';

function isPublicHttps(value: string): boolean {
  if (!/^https:\/\/[^/\\\s]/i.test(value)) return false;
  try {
    // URL normalizes shortened IPv4 addresses (127.1) and compresses IPv6.
    const host = new URL(value).hostname.toLowerCase().replace(/\.$/, '');
    if (host.startsWith('[')) {
      // Only global unicast (2000::/3), excluding loopback, local and IPv4-mapped hosts.
      return /^\[[23][\da-f]{3}:/.test(host);
    }
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return !/^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168)\./.test(host);
    }
    return host.includes('.') && !/(^|\.)(localhost|local|lan|home\.arpa)$/.test(host);
  } catch {
    return false;
  }
}

// Expo inlines these exact environment accesses in the phone bundle.
const api = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
const web = process.env.EXPO_PUBLIC_WEB_URL?.trim();
const release = typeof __DEV__ === 'undefined' ? process.env.NODE_ENV === 'production' : !__DEV__;

if (Platform.OS !== 'web' && release) {
  if (!api || !isPublicHttps(api)) {
    throw new Error(
      'Set EXPO_PUBLIC_API_URL to a public HTTPS address before building for release.',
    );
  }
  if (!web || !isPublicHttps(web)) {
    throw new Error(
      'Set EXPO_PUBLIC_WEB_URL to a public HTTPS address before building for release.',
    );
  }
}

// The web preview uses its own origin. Local simulators use the development servers.
export const API_URL = api || (Platform.OS === 'web' ? '' : 'http://localhost:4000');
export const WEB_URL = web || 'http://localhost:3000';
