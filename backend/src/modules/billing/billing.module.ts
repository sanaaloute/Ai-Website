import { Module } from '@nestjs/common';
import { BillingController, PublicSiteCommerceController, SitePaymentsController } from './billing.controller';
import { BillingService } from './billing.service';

@Module({
  controllers: [BillingController, SitePaymentsController, PublicSiteCommerceController],
  providers: [BillingService],
})
export class BillingModule {}
