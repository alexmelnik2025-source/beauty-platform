import type { NextConfig } from 'next';
import { join } from 'node:path';

/** Where the API runs. The browser only talks to this web server; /v1/* is passed on. */
const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:4000';

/** Every language of the site (LOCALES in lib/i18n/languages.ts), as a route pattern. */
const languages = 'pl|uk|ru|en|tr|sq|lt|de|fr|es|it|pt|lv|et|cs|sk|nl|ro|bg|hr|sl|da|sv|fi|el|hu';

const config: NextConfig = {
  output: 'standalone',
  // Include the workspace packages used by @beauty/api-client in the runtime trace.
  outputFileTracingRoot: join(process.cwd(), '../..'),
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/v1/:path*', destination: `${apiUrl}/v1/:path*` }];
  },
  async redirects() {
    return [
      { source: '/', destination: '/pl', permanent: false },
      { source: '/:locale/app/shop/stock', destination: '/:locale/app/shop', permanent: true },
      { source: '/app/shop/stock', destination: '/pl/app/shop', permanent: true },
      // The order email uses the public API URL. Browser navigation opens the receipt.
      {
        source: '/v1/public/shop/orders/:token',
        has: [{ type: 'header', key: 'accept', value: '.*text/html.*' }],
        destination: '/s/order/:token',
        permanent: false,
      },
      // Links in account emails have no language prefix.
      { source: '/verify-email', destination: '/pl/verify-email', permanent: false },
      { source: '/reset-password', destination: '/pl/reset-password', permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        // Nothing may be shown inside another site's frame…
        source: `/:path((?!(?:${languages})/b/).*)`,
        headers: [{ key: 'X-Frame-Options', value: 'DENY' }],
      },
      {
        // The pages under a salon's (a specialist, the terms) are not for a frame either…
        source: `/:locale(${languages})/b/:slug/:page`,
        headers: [{ key: 'X-Frame-Options', value: 'DENY' }],
      },
      {
        // …except the booking page: the salon's own site shows it in a window (public/embed.js).
        source: `/:locale(${languages})/b/:slug`,
        headers: [{ key: 'Content-Security-Policy', value: 'frame-ancestors *' }],
      },
    ];
  },
};

export default config;
