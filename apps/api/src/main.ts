import 'reflect-metadata';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { deliveryStatus, loadConfig } from './config/config';
import { formatTiming, SLOW_REQUEST_MS } from './common/request-timing';

/** Longer than the idle time of the web app's and a load balancer's kept-alive connections. */
const KEEP_ALIVE_MS = 65_000;

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // JSON logs in production for log collectors; readable logs locally.
    logger: new ConsoleLogger({ json: config.NODE_ENV === 'production' }),
  });
  const http = new Logger('HTTP');
  configureApp(app, {
    docs: config.NODE_ENV !== 'production',
    // The phone apps' web preview (pnpm mobile:client --web) runs on another port or the Mac's
    // LAN address; owner's test 05.11.2026: "no connection to the server" without CORS.
    cors: config.NODE_ENV === 'development' ? 'any' : config.CORS_ORIGINS,
    // Local development: one line per request with its time and database share.
    timing:
      config.NODE_ENV === 'development'
        ? (timing) => {
            if (timing.totalMs >= SLOW_REQUEST_MS) http.warn(`slow: ${formatTiming(timing)}`);
            else http.log(formatTiming(timing));
          }
        : undefined,
  });
  if (config.TRUST_PROXY > 0) app.set('trust proxy', config.TRUST_PROXY);
  app.enableShutdownHooks();
  // No host: Node listens on every interface (IPv4 and IPv6), so a phone in the same Wi-Fi
  // reaches the API at http://<Mac's address>:4000 (pnpm mobile:client / mobile:business).
  await app.listen(config.PORT);
  // The web app passes /v1 on to the API over kept-alive connections. Node closes an idle one
  // after 5 s, and a request sent on it at that very moment fails ("Failed to proxy … ECONNRESET",
  // seen in CI 22.11.2026 on "Sprawdź bon"). Keep idle connections longer than the proxy does.
  const server = app.getHttpServer();
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.headersTimeout = KEEP_ALIVE_MS + 1_000;
  const logger = new Logger('Bootstrap');
  logger.log(deliveryStatus(config));
  logger.log(`API listening on http://localhost:${config.PORT}/v1`);
  if (config.NODE_ENV !== 'production') {
    logger.log(`API docs: http://localhost:${config.PORT}/v1/docs`);
  }
}

void bootstrap();
