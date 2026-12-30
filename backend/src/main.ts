// Sentry init must run before any other import (loads dotenv itself; no-op
// without SENTRY_DSN).
import './instrument';
import 'dotenv/config';

import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { json, Request, Response, NextFunction, urlencoded } from 'express';
import { setDefaultResultOrder } from 'node:dns';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { env, resetEnvCache } from './config/env';

type CorsMiddleware = (req: Request, res: Response, next: NextFunction) => void;
// cors ships without bundled types here; wrap with an explicit typed signature.
const createCors = require('cors') as (options: Record<string, unknown>) => CorsMiddleware;

async function bootstrap() {
  // Prefer IPv4 when dual-stack hosts expose broken IPv6 routes from certain ISPs.
  setDefaultResultOrder('ipv4first');
  resetEnvCache();
  const e = env();
  const logger = new Logger('Bootstrap');

  const adapter = new ExpressAdapter();
  const app = await NestFactory.create(AppModule, adapter, { bodyParser: false });

  const configuredOrigins = e.frontendOrigin
    ? e.frontendOrigin.split(',').map((o) => o.trim())
    : ['http://localhost:3000'];

  const extraOrigins = [e.appUrl, e.siteUrl]
    .filter((o): o is string => Boolean(o) && !configuredOrigins.includes(o));

  const allowedOrigins = [...configuredOrigins, ...extraOrigins];

  const credentialsCors = createCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: unknown) => void) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, origin ?? true);
      } else {
        callback(new Error(`CORS blocked origin: ${origin}`), false);
      }
    },
    credentials: e.corsCredentials,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Webhook-Hash', 'x-yengapay-event', 'X-Requested-With'],
  });

  // Public storefront endpoints (checkout, order status, contact/booking forms)
  // are called from merchants' custom domains and must never rely on cookies.
  const publicCors = createCors({
    origin: '*',
    credentials: false,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Accept'],
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/public/')) return publicCors(req, res, next);
    return credentialsCors(req, res, next);
  });

  app.use(cookieParser());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (app.getHttpAdapter().getInstance() as any).set('trust proxy', 1);

  // Preserve exact raw bytes for every JSON request so YengaPay HMAC-SHA256
  // (X-Webhook-Hash) is verified against what the sender signed.
  app.use(
    json({
      limit: '10mb',
      verify: (req: Request, _res: Response, buf: Buffer) => {
        (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(urlencoded({ extended: true, limit: '2mb' }));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());

  await app.listen(e.port, e.host);
  logger.log(`AI-Website API Gateway running on http://${e.host}:${e.port}`);
}

bootstrap();
