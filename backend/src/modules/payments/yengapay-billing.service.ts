import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/lib/prisma.service';
import { env } from '@/config/env';
import { PAID_PLAN_IDS, PLANS, PLAN_CURRENCY, PlanId } from '@/lib/plans';
import {
  NormalizedPaymentStatus,
  YengaPayCredentials,
  createPaymentIntent,
  getPaymentIntent,
} from '@/lib/yengapay-core';

export interface PaymentOutcomeInput {
  status: Exclude<NormalizedPaymentStatus, ''>;
  transId?: string;
  paymentIntentId?: string;
  grossAmount?: number | null;
  netAmount?: number | null;
  fees?: number | null;
  currency?: string | null;
  paymentSource?: string | null;
  operatorTransactionId?: string | null;
  isSandbox?: boolean | null;
}

export interface ApplyOutcomeResult {
  matched: boolean;
  status: string | null;
  activated: boolean;
  alreadyApplied?: boolean;
}

export function paymentAmountMatches(
  expectedXof: number,
  gross: number | null | undefined,
  net: number | null | undefined,
): boolean {
  const hasGross = gross !== undefined && gross !== null;
  const hasNet = net !== undefined && net !== null;
  if (!hasGross && !hasNet) return true; // HMAC already authenticates provider payload
  // YengaPay deducts fees from gross by default (net != order total); when fees
  // are paid by the buyer, merchant net equals order total. Accept either match.
  return (hasGross && Math.round(gross as number) === expectedXof) || (hasNet && Math.round(net as number) === expectedXof);
}

function sanitizeRedirectUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

@Injectable()
export class YengaPayBillingService {
  private readonly logger = new Logger(YengaPayBillingService.name);

  constructor(private readonly prisma: PrismaService) {}

  get configured(): boolean {
    const e = env();
    return Boolean(e.yengapayApiKey && e.yengapayGroupId && e.yengapayProjectId && e.yengapayWebhookSecret);
  }

  getCredentials(): YengaPayCredentials {
    const e = env();
    return {
      apiKey: e.yengapayApiKey,
      groupId: e.yengapayGroupId,
      projectId: e.yengapayProjectId,
      webhookSecret: e.yengapayWebhookSecret,
      environment: e.yengapayEnvironment,
      baseUrl: e.yengapayBaseUrl,
    };
  }

  private resolvePlanAndInterval(body: {
    plan?: string;
    interval?: string;
    priceId?: string;
    billingMode?: string;
  }): { plan: PlanId; interval: 'month' | 'year' } | null {
    let plan: PlanId | null = null;
    if (body.plan && (PAID_PLAN_IDS as string[]).includes(body.plan)) {
      plan = body.plan as PlanId;
    } else if (body.priceId) {
      const low = body.priceId.toLowerCase();
      for (const id of PAID_PLAN_IDS) {
        if (low.includes(id)) {
          plan = id;
          break;
        }
      }
    }
    if (!plan) return null;
    const priceLow = (body.priceId ?? '').toLowerCase();
    const interval: 'month' | 'year' =
      body.interval === 'year' ||
      body.interval === 'yearly' ||
      body.billingMode === 'yearly' ||
      body.billingMode === 'year' ||
      priceLow.includes('year') ||
      priceLow.includes('yearly')
        ? 'year'
        : 'month';
    return { plan, interval };
  }

  async createCheckoutSession(params: {
    userId: string;
    plan?: string;
    interval?: string;
    priceId?: string;
    billingMode?: string;
    successUrl?: string;
  }): Promise<{
    url: string;
    checkoutUrl: string;
    reference: string;
    paymentId: string;
    amount: number;
    currency: 'XOF';
    isSandbox: boolean;
    status: string;
  }> {
    const resolved = this.resolvePlanAndInterval(params);
    if (!resolved) {
      throw new HttpException(
        { success: false, error: 'Forfait invalide. Choisissez Essentiel, Entreprise ou Business.' },
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!this.configured) {
      throw new HttpException(
        {
          success: false,
          code: 'YENGAPAY_NOT_CONFIGURED',
          error: "Le paiement Mobile Money YengaPay de la plateforme n'est pas encore configuré (clé API, groupe et projet requis).",
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const { plan, interval } = resolved;
    const def = PLANS[plan];
    const amount = interval === 'year' ? def.priceYearly : def.priceMonthly;
    const reference = `SUB-${randomBytes(10).toString('hex').toUpperCase()}`;

    const record = await this.prisma.payments.create({
      data: {
        user_id: params.userId,
        reference,
        provider: 'yengapay',
        amount,
        currency: PLAN_CURRENCY,
        status: 'pending',
        plan,
        billing_interval: interval,
        metadata: {
          purpose: 'platform_subscription',
          periodDays: interval === 'year' ? 365 : 30,
          successUrl: sanitizeRedirectUrl(params.successUrl),
        },
      },
    });

    try {
      const intent = await createPaymentIntent(this.getCredentials(), {
        amountXof: amount,
        reference,
        articles: [
          {
            title: `AI-Website ${def.label} — ${interval === 'year' ? '12 mois' : '30 jours'}`,
            description: 'Forfait plateforme (Mobile Money, Burkina Faso)',
            price: amount,
          },
        ],
      });
      if (env().yengapayEnvironment !== 'production' && !intent.isSandbox) {
        await this.prisma.payments.update({
          where: { id: record.id },
          data: { status: 'sandbox_mismatch', is_sandbox: false, updated_at: new Date() },
        });
        throw new Error("La clé YengaPay configurée n'est pas une clé SANDBOX (isSandbox=false). Opération annulée par sécurité.");
      }
      const updated = await this.prisma.payments.update({
        where: { id: record.id },
        data: {
          payment_intent_id: intent.intentId || null,
          checkout_url: intent.checkoutUrl,
          is_sandbox: intent.isSandbox,
          updated_at: new Date(),
        },
      });
      return {
        url: intent.checkoutUrl,
        checkoutUrl: intent.checkoutUrl,
        reference,
        paymentId: updated.id,
        amount,
        currency: 'XOF',
        isSandbox: intent.isSandbox,
        status: updated.status,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur YengaPay';
      await this.prisma.payments
        .update({
          where: { id: record.id },
          data: { status: 'failed', metadata: { error: message.slice(0, 240) }, updated_at: new Date() },
        })
        .catch(() => undefined);
      this.logger.warn(`Platform YengaPay checkout failed for ${reference}: ${message}`);
      throw new HttpException(
        { success: false, error: `Impossible de créer le paiement Mobile Money : ${message}` },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  async applyOutcome(reference: string, outcome: PaymentOutcomeInput): Promise<ApplyOutcomeResult> {
    return this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "payments" WHERE "reference" = ${reference} FOR UPDATE
        `;
        if (locked.length === 0) return { matched: false, status: null, activated: false };
        const row = await tx.payments.findUnique({ where: { id: locked[0].id } });
        if (!row) return { matched: false, status: null, activated: false };

        if (row.status === 'paid') {
          return { matched: true, status: 'paid', activated: false, alreadyApplied: true };
        }

        let nextStatus: string = outcome.status;
        if (nextStatus === 'paid') {
          const currencyOk = !outcome.currency || outcome.currency.toUpperCase() === PLAN_CURRENCY;
          const amountOk = paymentAmountMatches(row.amount, outcome.grossAmount, outcome.netAmount);
          if (!currencyOk || !amountOk) {
            nextStatus = 'amount_mismatch';
            this.logger.error(
              `Platform payment ${reference} amount/currency mismatch: expected ${row.amount} XOF, got gross=${outcome.grossAmount} net=${outcome.netAmount} currency=${outcome.currency}`,
            );
          }
        }

        // Terminal failed/cancelled must not be downgraded back to pending.
        if (nextStatus === 'pending' && (row.status === 'failed' || row.status === 'cancelled')) {
          nextStatus = row.status;
        }

        const prevMeta = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : {};
        const now = new Date();
        const activated = nextStatus === 'paid' && row.status !== 'paid';

        await tx.payments.update({
          where: { id: row.id },
          data: {
            status: nextStatus,
            paid_at: nextStatus === 'paid' ? row.paid_at ?? now : row.paid_at,
            payment_intent_id: row.payment_intent_id ?? (outcome.paymentIntentId || null),
            external_transaction_id: outcome.transId || row.external_transaction_id,
            payment_source: outcome.paymentSource || row.payment_source,
            is_sandbox: outcome.isSandbox ?? row.is_sandbox,
            metadata: {
              ...prevMeta,
              ...(outcome.fees !== undefined && outcome.fees !== null ? { lastFeesXof: outcome.fees } : {}),
              ...(outcome.operatorTransactionId ? { operatorTransactionId: outcome.operatorTransactionId } : {}),
              lastStatus: nextStatus,
              lastUpdatedAt: now.toISOString(),
            } as Prisma.InputJsonValue,
            updated_at: now,
          },
        });

        if (activated) {
          const plan = row.plan && (PAID_PLAN_IDS as string[]).includes(row.plan) ? (row.plan as PlanId) : null;
          if (plan) {
            const interval: 'month' | 'year' = row.billing_interval === 'year' ? 'year' : 'month';
            const periodDays = interval === 'year' ? 365 : 30;
            const activeSub = await tx.subscriptions.findFirst({
              where: { user_id: row.user_id, status: 'active', current_period_end: { gt: now } },
              orderBy: { current_period_end: 'desc' },
            });
            const baseDate = activeSub?.current_period_end && activeSub.current_period_end > now ? activeSub.current_period_end : now;
            const periodEnd = new Date(baseDate.getTime() + periodDays * 86_400_000);

            await tx.subscriptions.upsert({
              where: { external_subscription_id: reference },
              create: {
                user_id: row.user_id,
                external_subscription_id: reference,
                provider: 'yengapay',
                currency: PLAN_CURRENCY,
                status: 'active',
                plan,
                amount: row.amount,
                billing_interval: interval,
                current_period_start: now,
                current_period_end: periodEnd,
                payment_method: outcome.paymentSource || 'mobile_money',
                metadata: { reference, paymentIntentId: outcome.paymentIntentId ?? row.payment_intent_id, isSandbox: outcome.isSandbox ?? row.is_sandbox },
              },
              update: {
                status: 'active',
                current_period_end: periodEnd,
                cancel_at_period_end: false,
                canceled_at: null,
                updated_at: now,
              },
            });

            await tx.users.update({
              where: { id: row.user_id },
              data: { subscribed: true, subscription_type: plan, updated_at: now },
            });
          }
        }

        return { matched: true, status: nextStatus, activated };
      },
      { maxWait: 10_000, timeout: 20_000 },
    );
  }

  async syncPaymentForUser(reference: string, userId: string): Promise<string> {
    const row = await this.prisma.payments.findUnique({ where: { reference } });
    if (!row || row.user_id !== userId) {
      throw new HttpException({ success: false, error: 'Paiement introuvable.' }, HttpStatus.NOT_FOUND);
    }
    if (row.status === 'pending' && this.configured) {
      await this.reconcileRow(reference, row.payment_intent_id);
    }
    const fresh = await this.prisma.payments.findUnique({ where: { id: row.id } });
    return fresh?.status ?? row.status;
  }

  private async reconcileRow(reference: string, intentId?: string | null): Promise<void> {
    try {
      const creds = this.getCredentials();
      let live = intentId ? await getPaymentIntent(creds, intentId) : null;
      if (!live) live = await getPaymentIntent(creds, reference);
      if (!live || !live.status) return;
      await this.applyOutcome(reference, {
        status: live.status,
        paymentIntentId: live.intentId,
        grossAmount: live.grossAmount,
        netAmount: live.netAmount,
        currency: live.currency,
        paymentSource: live.paymentSource,
        isSandbox: live.isSandbox,
      });
    } catch (err) {
      this.logger.warn(
        `Best-effort YengaPay status reconciliation skipped for ${reference}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async syncLatestPendingForUser(userId: string): Promise<{ reference: string | null; status: string | null }> {
    const row = await this.prisma.payments.findFirst({
      where: { user_id: userId, status: 'pending' },
      orderBy: { created_at: 'desc' },
    });
    if (!row) return { reference: null, status: null };
    if (this.configured) await this.reconcileRow(row.reference, row.payment_intent_id);
    const fresh = await this.prisma.payments.findUnique({ where: { id: row.id }, select: { status: true, reference: true } });
    return { reference: fresh?.reference ?? row.reference, status: fresh?.status ?? row.status };
  }

  async getPaymentStatusForUser(reference: string, userId: string) {
    const initial = await this.prisma.payments.findUnique({ where: { reference } });
    if (!initial || initial.user_id !== userId) {
      throw new HttpException({ success: false, error: 'Paiement introuvable.' }, HttpStatus.NOT_FOUND);
    }
    if (initial.status === 'pending' && this.configured) {
      await this.reconcileRow(reference, initial.payment_intent_id);
    }
    const row = await this.prisma.payments.findUnique({ where: { id: initial.id } });
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { subscribed: true, subscription_type: true },
    });
    return {
      reference: row?.reference,
      status: row?.status,
      plan: row?.plan,
      billingInterval: row?.billing_interval,
      amount: row?.amount,
      currency: row?.currency ?? 'XOF',
      isSandbox: row?.is_sandbox ?? null,
      paidAt: row?.paid_at ?? null,
      checkoutUrl: row?.status === 'pending' ? row.checkout_url : null,
      currentPlan: user?.subscription_type ?? 'trial',
      subscribed: Boolean(user?.subscribed),
    };
  }

  async listPaymentsForUser(userId: string, take = 25) {
    return this.prisma.payments.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
      take: Math.min(Math.max(take, 1), 100),
      select: {
        reference: true,
        status: true,
        plan: true,
        billing_interval: true,
        amount: true,
        currency: true,
        is_sandbox: true,
        created_at: true,
        paid_at: true,
      },
    });
  }

  async cancelUserSubscription(userId: string, subscriptionId?: string): Promise<{ ok: boolean }> {
    const where: Prisma.subscriptionsWhereInput = subscriptionId
      ? { id: subscriptionId, user_id: userId, status: 'active' }
      : { user_id: userId, status: 'active' };
    const subs = await this.prisma.subscriptions.findMany({ where });
    if (subs.length === 0) {
      throw new HttpException({ success: false, error: 'Aucun abonnement actif trouvé.' }, HttpStatus.NOT_FOUND);
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      for (const sub of subs) {
        await tx.subscriptions.update({
          where: { id: sub.id },
          data: { cancel_at_period_end: true, cancellation_reason: 'Annulation demandée par le client', canceled_at: now, updated_at: now },
        });
      }
      // User keeps paid access until current_period_end; mark immediately canceled
      // only when there is no current period end in the future.
      await this.recomputeUserSubscriptionFlag(tx, userId, now);
    });
    return { ok: true };
  }

  async cancelSubscriptionById(id: string, reason?: string): Promise<void> {
    const sub = await this.prisma.subscriptions.findUnique({ where: { id } });
    if (!sub) return;
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.subscriptions.update({
        where: { id },
        data: {
          status: 'canceled',
          cancellation_reason: reason || null,
          canceled_at: now,
          cancel_at_period_end: true,
          updated_at: now,
        },
      });
      await tx.users.update({ where: { id: sub.user_id }, data: { subscribed: false, subscription_type: 'trial', updated_at: now } });
    });
  }

  async recomputeUserSubscriptionFlag(tx: Prisma.TransactionClient, userId: string, now: Date): Promise<void> {
    const stillActive = await tx.subscriptions.findFirst({
      where: {
        user_id: userId,
        status: 'active',
        OR: [{ current_period_end: null }, { current_period_end: { gt: now } }],
      },
      orderBy: { current_period_end: 'desc' },
    });
    if (!stillActive) {
      await tx.users.updateMany({ where: { id: userId }, data: { subscribed: false, subscription_type: 'trial', updated_at: now } });
    }
  }
}
