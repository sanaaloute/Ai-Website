import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  UseGuards,
  Headers,
  Param,
  Query,
  Req,
  Res,
  HttpStatus,
  HttpException,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { AuthGuard } from '@/common/guards/auth.guard';
import { CurrentUser } from '@/common/decorators/user.decorator';
import { User } from '@/types';
import { YengaPayBillingService } from '@/modules/payments/yengapay-billing.service';
import { YengaPayWebhookService } from '@/modules/payments/yengapay-webhook.service';
import { SitePaymentsService, SaveIntegrationBody } from '@/modules/payments/site-payments.service';
import { EntitlementsService } from './entitlements.service';
import { FEATURE_LABELS, FEATURE_REQUIRED_PLAN, PAID_PLAN_IDS, PLANS, PLAN_CURRENCY } from '@/lib/plans';
import { env } from '@/config/env';

@Controller('api')
export class BillingController {
  constructor(
    private readonly yengaPayBilling: YengaPayBillingService,
    private readonly webhooks: YengaPayWebhookService,
    private readonly entitlements: EntitlementsService,
  ) {}

  @Post('checkout')
  @UseGuards(AuthGuard)
  async checkout(
    @CurrentUser() user: User,
    @Body() body: { plan?: string; interval?: string; priceId?: string; billingMode?: string; successUrl?: string; cancelUrl?: string },
  ) {
    return this.yengaPayBilling.createCheckoutSession({
      userId: user.id,
      plan: body.plan,
      interval: body.interval,
      priceId: body.priceId,
      billingMode: body.billingMode,
      successUrl: body.successUrl,
    });
  }

  @Post('billing/portal')
  @UseGuards(AuthGuard)
  async portal(@Body() body: { returnUrl?: string }) {
    return { url: body.returnUrl || `${env().appUrl}/profile?billing=1` };
  }

  @Post('billing/sync-checkout-session')
  @UseGuards(AuthGuard)
  async syncCheckout(@CurrentUser() user: User, @Body() body: { reference?: string; transactionId?: string; sessionId?: string }) {
    const reference = body.reference || body.transactionId || body.sessionId;
    if (!reference) {
      const latest = await this.yengaPayBilling.syncLatestPendingForUser(user.id);
      return { ok: latest.status === 'paid', status: latest.status ?? 'none', reference: latest.reference };
    }
    const status = await this.yengaPayBilling.syncPaymentForUser(reference, user.id);
    return { ok: status === 'paid', status, reference };
  }

  @Get('payments/history')
  @UseGuards(AuthGuard)
  async paymentHistory(@CurrentUser() user: User) {
    return { currency: PLAN_CURRENCY, payments: await this.yengaPayBilling.listPaymentsForUser(user.id) };
  }

  @Get('payments/:reference/status')
  @UseGuards(AuthGuard)
  async paymentStatus(@CurrentUser() user: User, @Param('reference') reference: string) {
    return this.yengaPayBilling.getPaymentStatusForUser(reference, user.id);
  }

  @Post('billing/cancel')
  @UseGuards(AuthGuard)
  async cancelSubscription(@CurrentUser() user: User, @Body() body: { subscriptionId?: string }) {
    return this.yengaPayBilling.cancelUserSubscription(user.id, body.subscriptionId);
  }

  @Get('entitlements')
  @UseGuards(AuthGuard)
  async getEntitlements(@CurrentUser() user: User) {
    return { ok: true, ...(await this.entitlements.getEntitlements(user.id)) };
  }

  @Get('billing/plans')
  async getBillingPlans() {
    const plans = PAID_PLAN_IDS.map((id) => {
      const def = PLANS[id];
      return {
        id,
        label: def.label,
        priceMonthly: def.priceMonthly,
        priceYearly: def.priceYearly,
        currency: PLAN_CURRENCY,
        priceIdMonthly: null,
        priceIdYearly: null,
        periodDays: { month: 30, year: 365 },
        features: def.features.map((f) => ({
          id: f,
          label: FEATURE_LABELS[f],
          requiredPlan: FEATURE_REQUIRED_PLAN[f],
        })),
        limits: def.limits,
      };
    });
    return {
      ok: true,
      currency: PLAN_CURRENCY,
      paymentProvider: 'yengapay',
      paymentsEnabled: this.yengaPayBilling.configured,
      billingModel: 'prepaid_mobile_money',
      trial: {
        id: 'trial',
        label: PLANS.trial.label,
        priceMonthly: 0,
        priceYearly: 0,
        currency: PLAN_CURRENCY,
        features: [],
        limits: PLANS.trial.limits,
      },
      plans,
    };
  }

  @Post('webhooks/yengapay')
  @Post('payments/webhook')
  async yengaPayWebhook(
    @Req() req: Request,
    @Headers('x-webhook-hash') signature: string,
    @Headers('x-yengapay-event') eventName: string,
    @Res() res: Response,
  ) {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!rawBody) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ received: false, error: 'Raw body parser not configured' });
    }
    const result = await this.webhooks.handle(rawBody, signature, eventName);
    return res.status(result.statusCode).json(result.body);
  }
}

@Controller('api')
@UseGuards(AuthGuard)
export class SitePaymentsController {
  constructor(private readonly sitePayments: SitePaymentsService) {}

  @Get('projects/:projectId/payments/integration')
  async getIntegration(@CurrentUser() user: User, @Param('projectId') projectId: string) {
    return this.sitePayments.getIntegration(user.id, projectId);
  }

  @Put('projects/:projectId/payments/integration')
  async saveIntegration(
    @CurrentUser() user: User,
    @Param('projectId') projectId: string,
    @Body() body: SaveIntegrationBody,
  ) {
    return this.sitePayments.saveIntegration(user.id, projectId, body);
  }

  @Post('projects/:projectId/payments/integration/verify')
  async verifyIntegration(@CurrentUser() user: User, @Param('projectId') projectId: string) {
    return this.sitePayments.verifyIntegration(user.id, projectId);
  }

  @Get('projects/:projectId/orders')
  async listOrders(
    @CurrentUser() user: User,
    @Param('projectId') projectId: string,
    @Query('status') status?: string,
    @Query('paymentStatus') paymentStatus?: string,
  ) {
    return this.sitePayments.listMerchantOrders(user.id, projectId, { status, paymentStatus });
  }

  @Patch('projects/:projectId/orders/:orderId')
  async updateOrder(
    @CurrentUser() user: User,
    @Param('projectId') projectId: string,
    @Param('orderId') orderId: string,
    @Body() body: { fulfillmentStatus?: string; markPaid?: boolean; manualPaymentReference?: string },
  ) {
    return this.sitePayments.updateMerchantOrder(user.id, projectId, orderId, body);
  }

  @Post('projects/:projectId/orders/:orderId/simulate-sandbox')
  async simulateSandboxPayment(
    @CurrentUser() user: User,
    @Param('projectId') projectId: string,
    @Param('orderId') orderId: string,
  ) {
    return this.sitePayments.simulateSandboxPayment(user.id, projectId, orderId);
  }

  @Get('projects/:projectId/orders/:orderId/whatsapp-link')
  async whatsappLink(
    @CurrentUser() user: User,
    @Param('projectId') projectId: string,
    @Param('orderId') orderId: string,
    @Query('message') message?: string,
  ) {
    return this.sitePayments.getMerchantWhatsappLink(user.id, projectId, orderId, message);
  }

  @Get('projects/:projectId/submissions')
  async listSubmissions(@CurrentUser() user: User, @Param('projectId') projectId: string) {
    return this.sitePayments.listMerchantSubmissions(user.id, projectId);
  }

  @Patch('projects/:projectId/submissions/:submissionId')
  async updateSubmission(
    @CurrentUser() user: User,
    @Param('projectId') projectId: string,
    @Param('submissionId') submissionId: string,
    @Body() body: { status?: string },
  ) {
    return this.sitePayments.updateSubmissionStatus(user.id, projectId, submissionId, body.status ?? '');
  }
}

@Controller('api/public')
export class PublicSiteCommerceController {
  constructor(private readonly sitePayments: SitePaymentsService) {}

  @Get('sites/:siteKey/payment-config')
  async paymentConfig(@Param('siteKey') siteKey: string) {
    return this.sitePayments.getPublicSitePaymentConfig(siteKey);
  }

  @Post('sites/:siteKey/checkout')
  async checkout(
    @Param('siteKey') siteKey: string,
    @Body() body: Record<string, unknown>,
    @Query('preview') preview?: string,
  ) {
    const preferDraft = (body.preview === true || preview === '1' || preview === 'true') && env().nodeEnv !== 'production';
    return this.sitePayments.createPublicOrder(siteKey, body, preferDraft);
  }

  @Get('orders/:reference/status')
  async orderStatus(@Param('reference') reference: string) {
    return this.sitePayments.getPublicOrderStatus(reference);
  }

  @Post('sites/:siteKey/submissions')
  async submitForm(@Param('siteKey') siteKey: string, @Body() body: Record<string, unknown>) {
    return this.sitePayments.createPublicSubmission(siteKey, body);
  }
}
