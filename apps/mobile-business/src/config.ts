import { Platform } from 'react-native';

/**
 * Address of the API. Set EXPO_PUBLIC_API_URL when building for phones (there is no server
 * yet — see docs/DEPLOY.md). The web preview is served next to the API, so it uses the same
 * address; a phone simulator on this computer reaches the API at localhost:4000.
 */
export const API_URL =
  process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '') ||
  (Platform.OS === 'web' ? '' : 'http://localhost:4000');

/** The web app with the booking pages (EXPO_PUBLIC_WEB_URL; locally the Next.js dev server). */
export const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL?.trim() || 'http://localhost:3000';
