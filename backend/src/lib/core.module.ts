import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { SupabaseService } from './supabase.service';
import { E2BService } from './e2b.service';
import { YengaPayBillingService } from '@/modules/payments/yengapay-billing.service';
import { YengaPayWebhookService } from '@/modules/payments/yengapay-webhook.service';
import { SitePaymentsService } from '@/modules/payments/site-payments.service';
import { AiGatewayService } from './ai-gateway.service';
import { ProviderBreakerService } from './provider-breaker.service';
import { StorageService } from './storage.service';
import { EncryptionService } from './encryption.service';
import { IntegrationTokenService } from './integration-token.service';
import { GithubService } from './github.service';
import { VercelService } from './vercel.service';
import { OpenhostService } from './openhost.service';
import { DeployService } from './deploy/deploy.service';
import { UnsupportedDockerDeployRunner } from './deploy/unsupported-docker.runner';
import { CoolifyDeployRunner } from './deploy/coolify.runner';
import { OpenhostDeployRunner } from './deploy/openhost.runner';

import { RedisService } from './redis.service';
import { SandboxStateService } from './sandbox-state.service';
import { IdempotencyService } from './idempotency.service';
import { CookieService } from './cookie.service';
import { MailService } from './mail.service';
import { PrismaService } from './prisma.service';
import { PlatformCredentialsService } from './platform-credentials.service';
import { AiPlatformConfigService } from './ai-platform-config.service';
import { EntitlementsService } from '@/modules/billing/entitlements.service';
import { MetricsService } from './metrics.service';
import { MetricsController } from './metrics.controller';
import { MetricsInterceptor } from './metrics.interceptor';
import { LocalStorageController } from './storage.controller';

@Global()
@Module({
  controllers: [MetricsController, LocalStorageController],
  providers: [
    SupabaseService,
    E2BService,
    YengaPayBillingService,
    YengaPayWebhookService,
    SitePaymentsService,
    AiGatewayService,
    ProviderBreakerService,
    StorageService,
    GithubService,
    VercelService,
    OpenhostService,
    DeployService,
    UnsupportedDockerDeployRunner,
    CoolifyDeployRunner,
    OpenhostDeployRunner,
    RedisService,
    SandboxStateService,
    IdempotencyService,
    CookieService,
    MailService,
    PrismaService,
    EncryptionService,
    IntegrationTokenService,
    PlatformCredentialsService,
    AiPlatformConfigService,
    EntitlementsService,
    MetricsService,
    { provide: APP_INTERCEPTOR, useClass: MetricsInterceptor },
  ],
  exports: [
    SupabaseService,
    E2BService,
    YengaPayBillingService,
    YengaPayWebhookService,
    SitePaymentsService,
    AiGatewayService,
    ProviderBreakerService,
    StorageService,
    GithubService,
    VercelService,
    OpenhostService,
    DeployService,
    UnsupportedDockerDeployRunner,
    CoolifyDeployRunner,
    OpenhostDeployRunner,
    RedisService,
    SandboxStateService,
    IdempotencyService,
    CookieService,
    MailService,
    PrismaService,
    EncryptionService,
    IntegrationTokenService,
    PlatformCredentialsService,
    AiPlatformConfigService,
    EntitlementsService,
    MetricsService,
  ],
})
export class CoreModule {}
