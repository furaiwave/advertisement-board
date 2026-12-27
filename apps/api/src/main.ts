import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import type { ServerResponse } from 'node:http';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { isHashed } from './admin/password';
import { AppModule } from './app.module';
import { nodeProblem } from './common/node-version';
import { loadConfig } from './config';
import { UPLOAD_URL_PREFIX } from './shared';

async function bootstrap() {
  // PAYPAL_CLIENT_ID, ADMIN_TOKEN, … from apps/api/.env when present (see .env.example).
  if (existsSync('.env')) process.loadEnvFile('.env');
  // The database and logos we create are for this user alone (no effect on Windows).
  process.umask(0o077);
  const config = loadConfig();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    rawBody: true, // PayPal signs the exact bytes of its messages
  });
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  // Security headers on every answer. The API only serves JSON and logos, so its own CSP is strict.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
    }),
  );
  // Ad text is small and logos come through /uploads, so a request body never needs much room.
  app.useBodyParser('json', { limit: '32kb' });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();

  // Uploaded logos. Served so that even a hostile SVG can't run script or load anything.
  mkdirSync(config.uploadsDir, { recursive: true });
  app.useStaticAssets(resolve(config.uploadsDir), {
    prefix: UPLOAD_URL_PREFIX,
    immutable: true,
    maxAge: '365d',
    setHeaders: (res: ServerResponse) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // The site may live on another origin than the API: let it show the logo.
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      );
    },
  });

  if (config.host) await app.listen(config.port, config.host);
  else await app.listen(config.port);

  const log = new Logger('Bootstrap');
  const problem = nodeProblem(process.versions.node);
  if (problem) log.warn(problem);
  log.log(`API on http://localhost:${config.port}/api`);
  if (!config.paypal)
    log.warn('PayPal is not configured: the board works, buying is disabled.');
  else {
    log.log(`PayPal: ${config.paypal.environment}`);
    if (!config.paypal.webhookId)
      log.warn(
        'PAYPAL_WEBHOOK_ID is not set: some chargebacks may go unnoticed.',
      );
    if (config.dataKeys.length === 0)
      log.warn(
        "DATA_KEY is not set: buyers' emails are stored readable. Run: npm run secrets",
      );
  }
  if (!config.adminToken)
    log.warn('ADMIN_TOKEN is not set: the admin panel is off.');
  else {
    if (!isHashed(config.adminToken))
      log.warn(
        'ADMIN_TOKEN holds the password itself. Store its hash instead: npm run secrets',
      );
    if (!config.adminTotpSecret)
      log.warn(
        'ADMIN_TOTP_SECRET is not set: the password alone opens the admin panel.',
      );
  }
}
void bootstrap();
