import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/lib/prisma.service';
import { env } from '@/config/env';
import { parseYengaPayWebhook, verifyYengaPayWebhookHash } from '@/lib/yengapay-core';
import { YengaPayBillingService } from './yengapay-billing.service';
import { SitePaymentsService } from './site-payments.service';

export interface WebhookHandleResult {
  statusCode: number;
  body: Record<string, unknown>;
}

/**
 * Single webhook endpoint for both:
 *  - platform subscription payments (`payments` table, platform webhook secret)
 *  - generated-site merchant orders (`site_orders` table, each merchant's own
 *    decrypted webhook secret — funds settle directly on the merchant's PSP account)
 *
 * Verification order matters: never apply any state transition before HMAC is
 * verified with the secret belonging to the exact owner of `reference`.
 */
@Injectable()
export class YengaPayWebhookService {
  private readonly logger = new Logger(YengaPayWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: YengaPayBillingService,
    private readonly sitePayments: SitePaymentsService,
  ) {}

  async handle(rawBody: Buffer, signature: string | undefined, eventNameHeader: string | undefined): Promise<WebhookHandleResult> {
    if (!rawBody || rawBody.length === 0) {
      return { statusCode: 400, body: { received: false, error: 'Empty webhook body' } };
    }

    let event;
    try {
      event = parseYengaPayWebhook(eventNameHeader, rawBody);
    } catch (err) {
      return { statusCode: 400, body: { received: false, error: err instanceof Error ? err.message : 'Invalid JSON' } };
    }

    if (event.kind !== 'payment') {
      // Payout webhooks (payout.success / payout.failed) share the same endpoint
      // on a merchant YengaPay project: acknowledge them without touching payins.
      this.logger.log(`Ignoring non-payin YengaPay webhook (${event.eventName || event.kind})`);
      return { statusCode: 200, body: { received: true, ignored: true, kind: event.kind } };
    }

    if (!event.reference) {
      return { statusCode: 400, body: { received: false, error: 'Missing payment reference' } };
    }

    const platformPayment = await this.prisma.payments.findUnique({
      where: { reference: event.reference },
      select: { id: true, status: true },
    });

    if (platformPayment) {
      const secret = env().yengapayWebhookSecret;
      if (!secret) {
        this.logger.error('Platform YengaPay webhook received but YENGAPAY_WEBHOOK_SECRET is not configured');
        return { statusCode: 503, body: { received: false, error: 'Platform webhook secret not configured' } };
      }
      if (!verifyYengaPayWebhookHash(secret, rawBody, signature)) {
        this.logger.warn(`Rejected invalid HMAC signature on platform payment webhook ${event.reference}`);
        return { statusCode: 401, body: { received: false, error: 'Invalid webhook signature' } };
      }
      const e = env();
      if (event.projectId && e.yengapayProjectId && String(event.projectId) !== String(e.yengapayProjectId)) {
        this.logger.warn(`Platform webhook projectId mismatch (${event.projectId}) for ${event.reference}`);
        return { statusCode: 200, body: { received: true, matched: false, reason: 'project_mismatch' } };
      }
      if (!event.status) {
        return { statusCode: 200, body: { received: true, matched: true, status: platformPayment.status, ignoredStatus: event.rawStatus } };
      }
      const result = await this.billing.applyOutcome(event.reference, {
        status: event.status,
        transId: event.transId,
        paymentIntentId: event.paymentIntentId,
        grossAmount: event.grossAmount,
        netAmount: event.netAmount,
        fees: event.fees,
        currency: event.currency,
        paymentSource: event.paymentSource,
        operatorTransactionId: event.operatorTransactionId,
        isSandbox: event.isSandbox,
      });
      return { statusCode: 200, body: { received: true, matched: true, status: result.status } };
    }

    const merchantMatch = await this.sitePayments.decryptWebhookSecretForOrder(event.reference);
    if (merchantMatch) {
      if (!merchantMatch.secret) {
        // Non-2xx asks YengaPay to retry after the merchant finishes entering
        // their webhook secret — never process an unauthenticated webhook.
        this.logger.warn(`Merchant webhook secret missing for order ${event.reference}; asking provider to retry later`);
        return { statusCode: 503, body: { received: false, error: 'Merchant webhook secret not configured' } };
      }
      if (!verifyYengaPayWebhookHash(merchantMatch.secret, rawBody, signature)) {
        this.logger.warn(`Rejected invalid HMAC signature on merchant order webhook ${event.reference}`);
        return { statusCode: 401, body: { received: false, error: 'Invalid webhook signature' } };
      }
      if (merchantMatch.yengapayProjectId && event.projectId && merchantMatch.yengapayProjectId !== String(event.projectId)) {
        this.logger.warn(`Merchant webhook projectId mismatch (${event.projectId}) for order ${event.reference}`);
        return { statusCode: 200, body: { received: true, matched: false, reason: 'project_mismatch' } };
      }
      if (!event.status) {
        return { statusCode: 200, body: { received: true, matched: true, ignoredStatus: event.rawStatus } };
      }
      const result = await this.sitePayments.applySiteOutcome(event.reference, {
        status: event.status,
        transId: event.transId,
        paymentIntentId: event.paymentIntentId,
        grossAmount: event.grossAmount,
        netAmount: event.netAmount,
        fees: event.fees,
        currency: event.currency,
        paymentSource: event.paymentSource,
        operatorTransactionId: event.operatorTransactionId,
        isSandbox: event.isSandbox,
      });
      return { statusCode: 200, body: { received: true, matched: result.matched, status: result.status } };
    }

    // Unknown references are acked with 200 so YengaPay stops retrying notifications
    // that can never match a local row (e.g. PayLinks created in the YengaPay console).
    this.logger.warn(`YengaPay webhook for unknown reference ${event.reference} acknowledged without action`);
    return { statusCode: 200, body: { received: true, matched: false } };
  }
}
