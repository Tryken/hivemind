import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { type ArgumentsHost, Catch, type ExceptionFilter, NotFoundException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { WsAdapter } from '@nestjs/platform-ws';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import { MAX_ATTACHMENT_BYTES } from '@ab/shared';
import { AppModule } from './app.module';
import type { AppConfig } from './config';
import type { Db } from './db/db';
import { registerOAuthHttp } from './oauth/well-known';

/** Builds the app without listening, so tests and main share one setup. */
export async function createApp(config: AppConfig, db: Db): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config, db),
    new FastifyAdapter({ trustProxy: true, bodyLimit: 1024 * 1024 }),
    { logger: config.env === 'test' ? false : ['error', 'warn', 'log'], abortOnError: false, rawBody: true },
  );
  app.setGlobalPrefix('api');
  app.useWebSocketAdapter(new WsAdapter(app));
  await app.register(fastifyCookie);
  registerOAuthHttp(app.getHttpAdapter().getInstance(), config.publicUrl);
  await app.register(fastifyMultipart, { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } });
  if (config.webDist && existsSync(config.webDist)) await serveWeb(app, config.webDist);
  app.enableShutdownHooks();
  return app;
}

/** Production: the server also delivers the built web app, with SPA fallback for client routes. */
async function serveWeb(app: NestFastifyApplication, root: string) {
  await app.register(fastifyStatic, {
    root,
    wildcard: true,
    setHeaders: (res, path) => {
      if (path.endsWith('.webmanifest')) res.setHeader('Content-Type', 'application/manifest+json');
      // The service worker and the manifest must always be revalidated so deploys reach installed apps.
      if (path.endsWith('sw.js') || path.endsWith('.webmanifest')) res.setHeader('Cache-Control', 'no-cache');
    },
  });
  app.useGlobalFilters(new SpaFallbackFilter());
}

/** Unknown non-API GET routes get index.html so the client router can take over; API 404s stay JSON. */
@Catch(NotFoundException)
export class SpaFallbackFilter implements ExceptionFilter {
  catch(exception: NotFoundException, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<FastifyRequest>();
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    if (req.method === 'GET' && !req.url.startsWith('/api')) return reply.type('text/html').sendFile('index.html');
    return reply.code(404).send(exception.getResponse());
  }
}
