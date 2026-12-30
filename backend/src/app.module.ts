import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';

import { CoreModule } from './lib/core.module';
import { GlobalRateLimitGuard } from './common/guards/global-rate-limit.guard';

import { AgentModule } from './modules/agent/agent.module';
import { SandboxModule } from './modules/sandbox/sandbox.module';
import { E2BModule } from './modules/e2b/e2b.module';
import { ProjectModule } from './modules/project/project.module';
import { IntegrationModule } from './modules/integration/integration.module';
import { BillingModule } from './modules/billing/billing.module';
import { ProfileModule } from './modules/profile/profile.module';
import { UtilModule } from './modules/util/util.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { AdminModule } from './modules/admin/admin.module';
import { PocketbaseModule } from './modules/pocketbase/pocketbase.module';
import { DatabaseModule } from './modules/database/database.module';
import { JobQueueModule } from './modules/job-queue/job-queue.module';
import { TemplatesModule } from './modules/templates/templates.module';
import { SiteBuilderModule } from './modules/site-builder/site-builder.module';

@Module({
  imports: [
    // Single source of truth: the repo-root `.env`. Loaded first so every app
    // (backend / frontend / admin) shares one file. A per-app `.env` can still
    // override for app-specific tweaks.
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['../.env', '.env'] }),
    CoreModule,
    AgentModule,
    SandboxModule,
    E2BModule,
    ProjectModule,
    IntegrationModule,
    BillingModule,
    ProfileModule,
    UtilModule,
    HealthModule,
    AuthModule,
    AdminModule,
    PocketbaseModule,
    DatabaseModule,
    JobQueueModule,
    TemplatesModule,
    // Imported last: contains the Host-header custom-domain catch-all controller.
    SiteBuilderModule,
  ],
  providers: [
    // Global per-IP rate limiting (Redis fixed window; skips /health|/live|/ready).
    { provide: APP_GUARD, useClass: GlobalRateLimitGuard },
  ],
})
export class AppModule {}
