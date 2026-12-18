import { type DynamicModule, Global, Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { HealthService } from './health/health.service';
import { AuthModule } from './auth/auth.module';
import { BoardModule } from './board/board.module';
import { AgentsModule } from './agents/agents.module';
import { EventsModule } from './events/events.module';
import { MachinesModule } from './machines/machines.module';
import { DesignModule } from './design/design.module';
import { RunsModule } from './runs/runs.module';
import { UpdateModule } from './update/update.module';
import { GithubModule } from './github/github.module';
import { SituationModule } from './situation/situation.module';
import { McpModule } from './mcp/mcp.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PushModule } from './push/push.module';
import { CONFIG, type AppConfig } from './config';
import { DB, type Db } from './db/db';

/** Config and database are created outside Nest (tests swap in PGlite) and provided globally. */
@Global()
@Module({})
export class CoreModule {
  static register(config: AppConfig, db: Db): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: CONFIG, useValue: config },
        // factory, not useValue: Nest hashes dynamic-module metadata and the db object is cyclic
        { provide: DB, useFactory: () => db },
      ],
      exports: [CONFIG, DB],
    };
  }
}

@Module({})
export class AppModule {
  static register(config: AppConfig, db: Db): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.register(config, db),
        AuthModule,
        EventsModule,
        PushModule,
        NotificationsModule,
        BoardModule,
        AgentsModule,
        MachinesModule,
        DesignModule,
        RunsModule,
        UpdateModule,
        McpModule,
        GithubModule,
        SituationModule,
      ],
      controllers: [HealthController],
      providers: [HealthService],
    };
  }
}
