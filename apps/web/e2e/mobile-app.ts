import { test, type Page } from '@playwright/test';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';

/**
 * Serves the web preview of a phone app (`expo export --platform web` → apps/<app>/dist)
 * and passes /v1 on to the API, like the web app does — so the app talks to the real API
 * from the same address. Screenshots of the preview show the owner what the app looks like.
 */
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
};

export async function serveApp(app: string): Promise<{ url: string; server: Server }> {
  const root = join(process.cwd(), '..', app, 'dist');
  if (!existsSync(join(root, 'index.html'))) throw new Error(`${root} is not built`);
  // Run before Expo in every mobile preview, including reloads and deep links.
  const html = readFileSync(join(root, 'index.html'), 'utf8').replace(
    '<head>',
    `<head>
    <script>
      delete Intl.NumberFormat.prototype.formatToParts;
      delete Intl.PluralRules;
      delete Intl.RelativeTimeFormat;
      delete Intl.DisplayNames;
    </script>`,
  );
  const mocked = test.info().project.name === 'app-mocked';
  const api = new URL(process.env.API_URL ?? 'http://localhost:4000');

  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path.startsWith('/v1/')) {
      if (mocked) {
        res.writeHead(502).end('API request was not mocked');
        return;
      }
      const upstream = request(
        {
          host: api.hostname,
          port: api.port,
          path: req.url,
          method: req.method,
          headers: { ...req.headers, host: api.host },
        },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        },
      );
      upstream.on('error', () => res.writeHead(502).end());
      req.pipe(upstream);
      return;
    }
    let file = normalize(join(root, decodeURIComponent(path)));
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) {
      file = join(root, 'index.html');
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    if (file === join(root, 'index.html')) {
      res.end(html);
      return;
    }
    createReadStream(file).pipe(res);
  });
  // Let the OS reserve a free port atomically for each preview, including on worker retries.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

/** Opens a section from the business app's bottom navigation. */
export async function openBusinessMenu(page: Page, section: string): Promise<void> {
  const more = page.getByRole('tab', { name: 'Więcej', exact: true });
  if ((await more.getAttribute('aria-selected')) !== 'true') await more.click();
  await page.getByRole('button', { name: section, exact: true }).click();
}

export async function openBusinessTeamHours(page: Page): Promise<void> {
  await openBusinessMenu(page, 'Zespół i grafik');
  await page.getByRole('button', { name: 'Grafik zespołu', exact: true }).click();
}

/** Opens the detail actions of a product or service without closing an already open row. */
export async function expandBusinessRow(page: Page, name: string): Promise<void> {
  const row = page.getByRole('button').filter({ has: page.getByText(name, { exact: true }) });
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
}
