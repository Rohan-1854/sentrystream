import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { type DynamicModule, type INestApplication, Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { GraphQLModule } from '@nestjs/graphql';
import { ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';
import type { Pool } from 'pg';
import { AskController } from './ask.controller.js';
import { AuthService } from './auth.js';
import { AuthController, HealthController, IncidentsController, ZonesController } from './controllers.js';
import { IncidentsResolver } from './graphql.js';
import { AuthGuard } from './guard.js';
import { IncidentsService } from './incidents.js';
import { LiveGateway } from './live.gateway.js';
import { StreamsController } from './media.js';
import { ReportsController, ReportsQueue } from './reports.controller.js';
import { POOL } from './tokens.js';

@Module({})
class ApiModule {
  static with(pool: Pool): DynamicModule {
    return {
      module: ApiModule,
      imports: [
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver: ApolloDriver, autoSchemaFile: true, playground: false,
          introspection: process.env.NODE_ENV !== 'production',
          includeStacktraceInErrorResponses: false,
          context: ({ req }: { req: unknown }) => ({ req }),
        }),
      ],
      controllers: [AuthController, IncidentsController, ZonesController, StreamsController, ReportsController, AskController, HealthController],
      providers: [
        { provide: POOL, useValue: pool },
        { provide: AuthService, useFactory: () => new AuthService(pool) },
        { provide: IncidentsService, useFactory: () => new IncidentsService(pool) },
        { provide: APP_GUARD, useClass: AuthGuard },
        IncidentsResolver, LiveGateway, ReportsQueue,
      ],
    };
  }
}

export async function createApi(pool: Pool, quiet = false): Promise<INestApplication> {
  const app = await NestFactory.create(ApiModule.with(pool), quiet ? { logger: false } : {});
  // Behind the web server every request comes from it, so login limits need the visitor's own address.
  if (process.env.TRUST_PROXY) (app.getHttpAdapter().getInstance() as Express).set('trust proxy', Number(process.env.TRUST_PROXY));
  app.use(cookieParser());
  app.enableShutdownHooks();
  return app;
}
