import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/lib/prisma.service';
import { EncryptionService } from '@/lib/encryption.service';
import { MailService } from '@/lib/mail.service';
import { EntitlementsService } from '@/modules/billing/entitlements.service';
import { env } from '@/config/env';
import { planHasFeature } from '@/lib/plans';
import {
  BF_PAYMENT_METHODS,
  DEFAULT_DELIVERY_ZONES,
  YengaPayCredentials,
  YengaPayApiError,
  createPaymentIntent,
  formatPhoneBfDisplay,
  formatXof,
  getPaymentIntent,
  maskPhoneBf,
  normalizePhoneBf,
  sanitizeDeliveryZones,
  sanitizeMethodIds,
} from '@/lib/yengapay-core';
import { PaymentOutcomeInput, paymentAmountMatches } from './yengapay-billing.service';
import {
  SiteBlueprint,
  extractPurchasableCatalog,
  parseSiteBlueprint,
} from '@/modules/site-builder/site-blueprint';

export interface SaveIntegrationBody {
  yengapayGroupId?: string;
  yengapayProjectId?: string;
  apiKey?: string;
  webhookSecret?: string;
  clearWebhookSecret?: boolean;
  environment?: string;
  confirmLive?: boolean;
  enabledMethods?: unknown;
  allowCod?: boolean;
  allowWhatsapp?: boolean;
  whatsappNumber?: string;
  deliveryZones?: unknown;
}

interface ResolvedSiteRow {
  id: string;
  user_id: string;
  name: string;
  site_slug: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class SitePaymentsService {
  private readonly logger = new Logger(SitePaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly entitlements: EntitlementsService,
    private readonly mail: MailService,
  ) {}

  get webhookUrl(): string {
    return `${env().publicApiUrl}/api/webhooks/yengapay`;
  }

  get returnUrl(): string {
    return `${env().publicApiUrl}/sites/payment-return`;
  }

  private async assertProjectOwner(userId: string, projectId: string): Promise<ResolvedSiteRow> {
    const project = await this.prisma.projects.findFirst({
      where: { id: projectId, user_id: userId },
      select: { id: true, user_id: true, name: true, site_slug: true },
    });
    if (!project) {
      throw new HttpException({ success: false, error: 'Projet introuvable ou accès refusé.' }, HttpStatus.NOT_FOUND);
    }
    return project;
  }

  private async resolvePublicProject(siteKey: string): Promise<ResolvedSiteRow> {
    const key = (siteKey || '').trim();
    if (!key || key.length > 80) {
      throw new HttpException({ success: false, error: 'Site invalide.' }, HttpStatus.BAD_REQUEST);
    }
    const project = await this.prisma.projects.findFirst({
      where: {
        OR: [...(UUID_RE.test(key) ? [{ id: key }] : []), { site_slug: key }],
      },
      select: { id: true, user_id: true, name: true, site_slug: true },
    });
    if (!project) {
      throw new HttpException({ success: false, error: 'Site introuvable.' }, HttpStatus.NOT_FOUND);
    }
    return project;
  }

  private async loadBlueprint(projectId: string, preferDraft = false): Promise<SiteBlueprint | null> {
    const row = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    const raw = preferDraft ? row?.draft ?? row?.published : row?.published ?? row?.draft;
    if (!raw) return null;
    try {
      return parseSiteBlueprint(raw);
    } catch {
      this.logger.error(`Stored blueprint for project ${projectId} failed validation`);
      return null;
    }
  }

  private credsFromRow(row: {
    yengapay_group_id: string;
    yengapay_project_id: string;
    api_key_enc: string;
    webhook_secret_enc: string | null;
    environment: string;
  }): YengaPayCredentials {
    const apiKey = this.encryption.decrypt(row.api_key_enc);
    if (!apiKey) {
      throw new HttpException(
        { success: false, error: "Clé API illisible : le serveur a changé sa clé de chiffrement. Enregistrez à nouveau votre clé YengaPay." },
        HttpStatus.BAD_REQUEST,
      );
    }
    return {
      apiKey,
      groupId: row.yengapay_group_id,
      projectId: row.yengapay_project_id,
      webhookSecret: row.webhook_secret_enc ? this.encryption.decrypt(row.webhook_secret_enc) ?? undefined : undefined,
      environment: row.environment === 'production' ? 'production' : 'sandbox',
    };
  }

  async getIntegration(userId: string, projectId: string) {
    await this.assertProjectOwner(userId, projectId);
    const row = await this.prisma.project_payment_integrations.findUnique({ where: { project_id: projectId } });
    const plan = await this.entitlements.getPlan(userId);
    return this.toIntegrationDto(row, planHasFeature(plan, 'yengapay_payments'));
  }

  private toIntegrationDto(
    row: {
      yengapay_group_id: string;
      yengapay_project_id: string;
      api_key_enc: string;
      webhook_secret_enc: string | null;
      environment: string;
      enabled_methods: string[];
      allow_cod: boolean;
      allow_whatsapp: boolean;
      whatsapp_number: string | null;
      delivery_zones: Prisma.JsonValue | null;
      last_verified_at: Date | null;
      last_verify_message: string | null;
      last_is_sandbox: boolean | null;
    } | null,
    canUseLive: boolean,
  ) {
    let apiKeyMasked: string | null = null;
    if (row) {
      const plain = this.encryption.decrypt(row.api_key_enc);
      if (plain) apiKeyMasked = `${plain.slice(0, 4)}••••${plain.slice(-4)}`;
    }
    return {
      configured: Boolean(row),
      provider: 'yengapay',
      environment: row?.environment ?? 'sandbox',
      yengapayGroupId: row?.yengapay_group_id ?? '',
      yengapayProjectId: row?.yengapay_project_id ?? '',
      hasApiKey: Boolean(row),
      apiKeyMasked,
      hasWebhookSecret: Boolean(row?.webhook_secret_enc),
      enabledMethods: sanitizeMethodIds(row?.enabled_methods ?? undefined),
      allowCod: row?.allow_cod ?? true,
      allowWhatsapp: row?.allow_whatsapp ?? true,
      whatsappNumber: row?.whatsapp_number ?? '',
      deliveryZones: sanitizeDeliveryZones(row?.delivery_zones ?? undefined, DEFAULT_DELIVERY_ZONES),
      lastVerifiedAt: row?.last_verified_at ?? null,
      lastVerifyMessage: row?.last_verify_message ?? null,
      lastIsSandbox: row?.last_is_sandbox ?? null,
      canUseLive,
      availableMethods: BF_PAYMENT_METHODS,
      webhookUrl: this.webhookUrl,
      returnUrl: this.returnUrl,
      consoleUrl: 'https://app.yengapay.com',
      setupSteps: [
        "Ouvrez app.yengapay.com et créez (ou sélectionnez) un projet pour votre boutique au Burkina Faso.",
        'Dans Paramètres → Clés API, créez une clé avec les scopes write-payment-intent et read-payment-intent.',
        'Dans Paramètres / Notifications, renseignez l’URL Webhook ci-dessous, générez le secret webhook (X-Webhook-Hash HMAC-SHA256) et collez-le ici. Collez aussi l’URL de redirection.',
        'Activez vos opérateurs (Orange Money, Moov Money, Wave, Telecel Money, Coris…) dans les paramètres de paiement YengaPay. Les fonds arrivent directement sur VOTRE compte YengaPay.',
      ],
    };
  }

  async saveIntegration(userId: string, projectId: string, body: SaveIntegrationBody) {
    await this.assertProjectOwner(userId, projectId);
    const existing = await this.prisma.project_payment_integrations.findUnique({ where: { project_id: projectId } });

    const groupId = (body.yengapayGroupId ?? existing?.yengapay_group_id ?? '').trim();
    const ypProjectId = (body.yengapayProjectId ?? existing?.yengapay_project_id ?? '').trim();
    if (!groupId || groupId.length > 100 || !/^[a-zA-Z0-9_-]+$/.test(groupId)) {
      throw new HttpException({ success: false, error: "ID de groupe (organisation) YengaPay invalide." }, HttpStatus.BAD_REQUEST);
    }
    if (!ypProjectId || ypProjectId.length > 100 || !/^[a-zA-Z0-9_-]+$/.test(ypProjectId)) {
      throw new HttpException({ success: false, error: "ID de projet YengaPay invalide." }, HttpStatus.BAD_REQUEST);
    }

    const incomingKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    if (!existing && !incomingKey) {
      throw new HttpException({ success: false, error: 'La clé API YengaPay est requise.' }, HttpStatus.BAD_REQUEST);
    }
    if (incomingKey && incomingKey.length < 10) {
      throw new HttpException({ success: false, error: 'Clé API YengaPay trop courte (minimum 10 caractères).' }, HttpStatus.BAD_REQUEST);
    }

    const environment = body.environment === 'production' ? 'production' : body.environment === 'sandbox' ? 'sandbox' : existing?.environment ?? 'sandbox';
    if (environment === 'production') {
      const plan = await this.entitlements.getPlan(userId);
      if (!planHasFeature(plan, 'yengapay_payments')) {
        // Reuse entitlements PlanLimitException via assertFeature for consistent 402 payload.
        await this.entitlements.assertFeature(userId, 'yengapay_payments');
      }
      if (!existing || existing.environment !== 'production') {
        if (body.confirmLive !== true) {
          throw new HttpException(
            {
              success: false,
              code: 'LIVE_CONFIRMATION_REQUIRED',
              error: "Pour passer en mode réel (argent réel), cochez la confirmation d'utilisation d'une clé de production YengaPay.",
            },
            HttpStatus.BAD_REQUEST,
          );
        }
      }
    }

    let webhookSecretEnc: string | null = existing?.webhook_secret_enc ?? null;
    if (body.clearWebhookSecret === true) webhookSecretEnc = null;
    if (typeof body.webhookSecret === 'string' && body.webhookSecret.trim()) {
      const secret = body.webhookSecret.trim();
      if (secret.length < 8) {
        throw new HttpException({ success: false, error: 'Le secret webhook doit contenir au moins 8 caractères.' }, HttpStatus.BAD_REQUEST);
      }
      webhookSecretEnc = this.encryption.encrypt(secret);
    }

    let whatsappNumber: string | null = existing?.whatsapp_number ?? null;
    if (body.whatsappNumber !== undefined) {
      const raw = body.whatsappNumber.trim();
      if (!raw) whatsappNumber = null;
      else {
        const norm = normalizePhoneBf(raw);
        if (!norm) {
          throw new HttpException({ success: false, error: 'Numéro WhatsApp invalide (ex. +226 70 12 34 56 ou 70 12 34 56).' }, HttpStatus.BAD_REQUEST);
        }
        whatsappNumber = norm;
      }
    }

    const data = {
      user_id: userId,
      provider: 'yengapay',
      yengapay_group_id: groupId,
      yengapay_project_id: ypProjectId,
      api_key_enc: incomingKey ? this.encryption.encrypt(incomingKey) : existing!.api_key_enc,
      webhook_secret_enc: webhookSecretEnc,
      environment,
      enabled_methods: body.enabledMethods !== undefined ? sanitizeMethodIds(body.enabledMethods) : existing?.enabled_methods?.length ? sanitizeMethodIds(existing.enabled_methods) : sanitizeMethodIds(undefined),
      allow_cod: body.allowCod !== undefined ? Boolean(body.allowCod) : existing?.allow_cod ?? true,
      allow_whatsapp: body.allowWhatsapp !== undefined ? Boolean(body.allowWhatsapp) : existing?.allow_whatsapp ?? true,
      whatsapp_number: whatsappNumber,
      delivery_zones: (body.deliveryZones !== undefined
        ? sanitizeDeliveryZones(body.deliveryZones, DEFAULT_DELIVERY_ZONES)
        : existing?.delivery_zones ?? DEFAULT_DELIVERY_ZONES) as Prisma.InputJsonValue,
      updated_at: new Date(),
    };

    const saved = existing
      ? await this.prisma.project_payment_integrations.update({ where: { project_id: projectId }, data })
      : await this.prisma.project_payment_integrations.create({ data: { ...data, project_id: projectId } });

    const plan = await this.entitlements.getPlan(userId);
    return this.toIntegrationDto(saved, planHasFeature(plan, 'yengapay_payments'));
  }

  async verifyIntegration(userId: string, projectId: string) {
    await this.assertProjectOwner(userId, projectId);
    const row = await this.prisma.project_payment_integrations.findUnique({ where: { project_id: projectId } });
    if (!row) {
      throw new HttpException({ success: false, error: 'Enregistrez d’abord vos identifiants YengaPay.' }, HttpStatus.BAD_REQUEST);
    }

    const warnings: string[] = [];
    try {
      const creds = this.credsFromRow(row);
      const reference = `CHK-${randomBytes(6).toString('hex').toUpperCase()}`;
      const intent = await createPaymentIntent(creds, {
        amountXof: 100,
        reference,
        articles: [{ title: 'Test de connexion boutique (non payé)', description: 'Vérification des clés API', price: 100 }],
      });

      if (intent.isSandbox && row.environment === 'production') {
        warnings.push("Attention : YengaPay renvoie isSandbox=true. Votre clé API est une clé de TEST — aucun argent réel ne sera encaissé avec cette clé.");
      } else if (!intent.isSandbox && row.environment !== 'production') {
        warnings.push("Attention : YengaPay indique que cette clé n'est PAS en sandbox. Un paiement effectué sur le lien de test utiliserait de vrais fonds.");
      }
      if (intent.paymentSources.length === 0) {
        warnings.push("Aucun moyen de paiement n'a été remonté dans paymentSources : vérifiez que vos opérateurs (Orange, Moov, Wave, Telecel…) sont activés dans votre console YengaPay.");
      }
      if (!row.webhook_secret_enc) {
        warnings.push("Aucun secret webhook enregistré : les paiements seront confirmés par interrogation périodique de YengaPay au lieu des notifications instantanées. Ajoutez le secret webhook pour recevoir les webhooks.");
      }

      const message = intent.isSandbox
        ? 'Connexion réussie en mode SANDBOX (test — aucun argent réel).'
        : 'Connexion réussie en mode PRODUCTION (encaissement réel activé).';

      await this.prisma.project_payment_integrations.update({
        where: { project_id: projectId },
        data: { last_verified_at: new Date(), last_verify_message: message, last_is_sandbox: intent.isSandbox, updated_at: new Date() },
      });

      const plan = await this.entitlements.getPlan(userId);
      const fresh = await this.prisma.project_payment_integrations.findUnique({ where: { project_id: projectId } });
      return {
        ok: true,
        message,
        isSandbox: intent.isSandbox,
        warnings,
        sampleCheckoutUrl: intent.checkoutUrl,
        integration: this.toIntegrationDto(fresh, planHasFeature(plan, 'yengapay_payments')),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Échec de la vérification YengaPay';
      await this.prisma.project_payment_integrations.update({
        where: { project_id: projectId },
        data: { last_verified_at: new Date(), last_verify_message: message.slice(0, 240), updated_at: new Date() },
      });
      return { ok: false, error: message, warnings };
    }
  }

  async getPublicSitePaymentConfig(siteKey: string) {
    const project = await this.resolvePublicProject(siteKey);
    const bp = await this.loadBlueprint(project.id);
    const integration = await this.prisma.project_payment_integrations.findUnique({ where: { project_id: project.id } });

    const wa = integration?.whatsapp_number || normalizePhoneBf(bp?.contact.whatsapp) || normalizePhoneBf(bp?.contact.phone);
    const methodsIds = sanitizeMethodIds(integration?.enabled_methods ?? bp?.payment.methods);
    return {
      siteId: project.id,
      siteSlug: project.site_slug,
      siteName: bp?.brand.name ?? project.name,
      provider: 'yengapay',
      currency: 'XOF',
      paymentsConfigured: Boolean(integration),
      environment: integration?.environment ?? 'sandbox',
      allowCod: integration?.allow_cod ?? bp?.payment.allowCod ?? true,
      allowWhatsapp: integration?.allow_whatsapp ?? bp?.payment.allowWhatsapp ?? true,
      whatsappAvailable: Boolean(wa),
      deliveryEnabled: bp?.payment.deliveryEnabled ?? true,
      pickupEnabled: bp?.payment.pickupEnabled ?? true,
      deliveryZones: bp?.payment.deliveryZones ?? DEFAULT_DELIVERY_ZONES,
      methods: BF_PAYMENT_METHODS.filter((m) => methodsIds.includes(m.id)),
      webhookUrl: this.webhookUrl,
    };
  }

  private async reconcileSiteOrder(reference: string): Promise<void> {
    try {
      const order = await this.prisma.site_orders.findUnique({ where: { reference } });
      if (!order || order.payment_status !== 'pending' || order.payment_method !== 'mobile_money') return;
      const integration = await this.prisma.project_payment_integrations.findUnique({ where: { project_id: order.project_id } });
      if (!integration) return;
      const creds = this.credsFromRow(integration);
      let live = order.payment_intent_id ? await getPaymentIntent(creds, order.payment_intent_id) : null;
      if (!live) live = await getPaymentIntent(creds, order.reference);
      if (!live || !live.status) return;
      await this.applySiteOutcome(reference, {
        status: live.status,
        paymentIntentId: live.intentId,
        grossAmount: live.grossAmount,
        netAmount: live.netAmount,
        currency: live.currency,
        paymentSource: live.paymentSource,
        isSandbox: live.isSandbox,
      });
    } catch (err) {
      this.logger.warn(`Site order reconciliation skipped for ${reference}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async createPublicOrder(siteKey: string, body: Record<string, unknown>, preferDraft = false) {
    const project = await this.resolvePublicProject(siteKey);
    const bp = await this.loadBlueprint(project.id, preferDraft);
    if (!bp) {
      throw new HttpException({ success: false, error: "Ce site n'a pas encore de contenu publié." }, HttpStatus.CONFLICT);
    }

    // Honeypot anti-spam: bots filling a hidden "website" field get a fake success.
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      return { ok: true, reference: 'IGNORED', status: 'accepted' };
    }

    const integration = await this.prisma.project_payment_integrations.findUnique({ where: { project_id: project.id } });
    const allowCod = integration?.allow_cod ?? bp.payment.allowCod;
    const allowWhatsapp = integration?.allow_whatsapp ?? bp.payment.allowWhatsapp;
    const merchantWhatsapp =
      integration?.whatsapp_number || normalizePhoneBf(bp.contact.whatsapp) || normalizePhoneBf(bp.contact.phone);

    const customerName = typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 100) : '';
    if (customerName.length < 2) {
      throw new HttpException({ success: false, error: 'Veuillez saisir votre nom complet.' }, HttpStatus.BAD_REQUEST);
    }
    const customerPhone = normalizePhoneBf(body.customerPhone);
    if (!customerPhone) {
      throw new HttpException(
        { success: false, error: 'Numéro de téléphone invalide. Saisissez un numéro burkinabè à 8 chiffres (ex. 70 12 34 56) ou +226...' },
        HttpStatus.BAD_REQUEST,
      );
    }
    const customerEmail = typeof body.customerEmail === 'string' && body.customerEmail.trim()
      ? body.customerEmail.trim().slice(0, 160)
      : null;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : null;
    const deliveryAddress = typeof body.deliveryAddress === 'string' ? body.deliveryAddress.trim().slice(0, 240) : null;

    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    if (rawItems.length === 0) {
      throw new HttpException({ success: false, error: 'Votre panier est vide.' }, HttpStatus.BAD_REQUEST);
    }

    // Prices come ONLY from the server-side blueprint catalog — never from client input.
    const catalog = extractPurchasableCatalog(bp);
    const validatedItems: Array<{ id: string; title: string; priceXof: number; quantity: number; lineTotalXof: number; description?: string }> = [];
    let subtotalXof = 0;
    for (const raw of rawItems) {
      const id = typeof (raw as { id?: unknown })?.id === 'string' ? ((raw as { id: string }).id) : '';
      const qtyRaw = Number((raw as { quantity?: unknown })?.quantity);
      const quantity = Number.isInteger(qtyRaw) ? qtyRaw : 0;
      const product = catalog.get(id);
      if (!product || quantity < 1 || quantity > 20) {
        throw new HttpException(
          { success: false, error: `Article indisponible ou quantité invalide (${id || 'inconnu'}). Rechargez la page.` },
          HttpStatus.BAD_REQUEST,
        );
      }
      const lineTotalXof = product.priceXof * quantity;
      subtotalXof += lineTotalXof;
      validatedItems.push({
        id: product.id,
        title: product.title,
        priceXof: product.priceXof,
        quantity,
        lineTotalXof,
        description: product.description,
      });
    }

    const deliveryEnabled = bp.payment.deliveryEnabled;
    const deliveryMode = !deliveryEnabled || body.deliveryMode === 'pickup' ? 'pickup' : 'delivery';
    let deliveryFeeXof = 0;
    let deliveryZoneLabel: string | null = deliveryMode === 'pickup' ? 'Retrait sur place' : null;
    if (deliveryMode === 'delivery') {
      const zones = bp.payment.deliveryZones.length > 0 ? bp.payment.deliveryZones : DEFAULT_DELIVERY_ZONES;
      const idx = Number(body.deliveryZoneIndex);
      const zone = Number.isInteger(idx) && idx >= 0 && idx < zones.length ? zones[idx] : null;
      if (!zone) {
        throw new HttpException({ success: false, error: 'Veuillez choisir votre zone / commune de livraison.' }, HttpStatus.BAD_REQUEST);
      }
      deliveryFeeXof = zone.feeXof;
      deliveryZoneLabel = zone.label;
    }

    const amountXof = subtotalXof + deliveryFeeXof;
    const paymentMethodRaw = typeof body.paymentMethod === 'string' ? body.paymentMethod : 'mobile_money';
    const paymentMethod = paymentMethodRaw === 'cod' || paymentMethodRaw === 'whatsapp' ? paymentMethodRaw : 'mobile_money';
    const reference = `CMD-BF-${randomBytes(9).toString('hex').toUpperCase()}`;

    const buildWhatsappUrl = (ref: string): string | null => {
      if (!merchantWhatsapp) return null;
      const lines = [
        `Bonjour ${bp.brand.name}, nouvelle commande ${ref} :`,
        ...validatedItems.map((it) => `- ${it.quantity} x ${it.title} : ${formatXof(it.lineTotalXof)}`),
        deliveryMode === 'delivery' ? `Livraison (${deliveryZoneLabel}) : ${formatXof(deliveryFeeXof)}` : 'Mode : Retrait sur place',
        `TOTAL : ${formatXof(amountXof)}`,
        `Nom : ${customerName}`,
        `Tél : ${formatPhoneBfDisplay(customerPhone)}`,
        deliveryAddress ? `Adresse : ${deliveryAddress}` : '',
        notes ? `Note : ${notes}` : '',
      ].filter(Boolean);
      return `https://wa.me/${merchantWhatsapp.slice(1)}?text=${encodeURIComponent(lines.join('\n'))}`;
    };

    if (paymentMethod === 'cod') {
      if (!allowCod) {
        throw new HttpException({ success: false, error: 'Le paiement à la livraison est désactivé sur cette boutique.' }, HttpStatus.BAD_REQUEST);
      }
      const order = await this.prisma.site_orders.create({
        data: {
          project_id: project.id,
          reference,
          customer_name: customerName,
          customer_phone: customerPhone,
          customer_email: customerEmail,
          delivery_mode: deliveryMode,
          delivery_zone: deliveryZoneLabel,
          delivery_address: deliveryAddress,
          items: validatedItems,
          notes,
          subtotal_xof: subtotalXof,
          delivery_fee_xof: deliveryFeeXof,
          amount_xof: amountXof,
          currency: 'XOF',
          payment_method: 'cod',
          payment_status: 'cod_due',
          fulfillment_status: 'confirmed',
        },
      });
      void this.notifyMerchantNewOrder(project.user_id, order, bp.brand.name, false);
      return {
        ok: true,
        reference,
        paymentStatus: order.payment_status,
        fulfillmentStatus: order.fulfillment_status,
        amountXof,
        deliveryFeeXof,
        currency: 'XOF',
        paymentMethod: 'cod',
        orderStatusUrl: `${env().publicApiUrl}/sites/order-status?reference=${encodeURIComponent(reference)}`,
        whatsappUrl: buildWhatsappUrl(reference),
        message: `Commande ${reference} enregistrée. Vous paierez ${formatXof(amountXof)} à la livraison.`,
      };
    }

    if (paymentMethod === 'whatsapp') {
      if (!allowWhatsapp) {
        throw new HttpException({ success: false, error: 'La commande WhatsApp est désactivée sur cette boutique.' }, HttpStatus.BAD_REQUEST);
      }
      const order = await this.prisma.site_orders.create({
        data: {
          project_id: project.id,
          reference,
          customer_name: customerName,
          customer_phone: customerPhone,
          customer_email: customerEmail,
          delivery_mode: deliveryMode,
          delivery_zone: deliveryZoneLabel,
          delivery_address: deliveryAddress,
          items: validatedItems,
          notes,
          subtotal_xof: subtotalXof,
          delivery_fee_xof: deliveryFeeXof,
          amount_xof: amountXof,
          currency: 'XOF',
          payment_method: 'whatsapp',
          payment_status: 'pending',
          fulfillment_status: 'pending',
        },
      });
      return {
        ok: true,
        reference,
        paymentStatus: order.payment_status,
        fulfillmentStatus: order.fulfillment_status,
        amountXof,
        deliveryFeeXof,
        currency: 'XOF',
        paymentMethod: 'whatsapp',
        orderStatusUrl: `${env().publicApiUrl}/sites/order-status?reference=${encodeURIComponent(reference)}`,
        whatsappUrl: buildWhatsappUrl(reference),
        message: `Commande ${reference} enregistrée. Envoyez le récapitulatif sur WhatsApp pour finaliser avec le vendeur.`,
      };
    }

    // Mobile Money (YengaPay hosted checkout)
    if (!integration) {
      throw new HttpException(
        {
          success: false,
          code: 'MOBILE_MONEY_NOT_CONFIGURED',
          error: "Le paiement Mobile Money en ligne n'est pas encore activé par ce vendeur. Choisissez le paiement à la livraison ou WhatsApp.",
          allowCod,
          allowWhatsapp,
        },
        HttpStatus.CONFLICT,
      );
    }

    const order = await this.prisma.site_orders.create({
      data: {
        project_id: project.id,
        reference,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        delivery_mode: deliveryMode,
        delivery_zone: deliveryZoneLabel,
        delivery_address: deliveryAddress,
        items: validatedItems,
        notes,
        subtotal_xof: subtotalXof,
        delivery_fee_xof: deliveryFeeXof,
        amount_xof: amountXof,
        currency: 'XOF',
        payment_method: 'mobile_money',
        payment_status: 'pending',
        fulfillment_status: 'pending',
      },
    });

    try {
      const creds = this.credsFromRow(integration);
      const articles = validatedItems.map((it) => ({
        title: `${it.title}${it.quantity > 1 ? ` (x${it.quantity})` : ''}`.slice(0, 90),
        description: (it.description ?? '').slice(0, 180),
        price: it.lineTotalXof,
      }));
      if (deliveryFeeXof > 0) {
        articles.push({ title: `Frais de livraison — ${deliveryZoneLabel ?? ''}`.slice(0, 90), description: 'Livraison', price: deliveryFeeXof });
      }

      const intent = await createPaymentIntent(creds, {
        amountXof,
        reference,
        articles,
        customerNumber: customerPhone.slice(1),
      });

      await this.prisma.site_orders.update({
        where: { id: order.id },
        data: {
          payment_intent_id: intent.intentId || null,
          checkout_url: intent.checkoutUrl,
          is_sandbox: intent.isSandbox,
          updated_at: new Date(),
        },
      });

      return {
        ok: true,
        reference,
        paymentStatus: 'pending',
        fulfillmentStatus: 'pending',
        amountXof,
        deliveryFeeXof,
        currency: 'XOF',
        paymentMethod: 'mobile_money',
        checkoutUrl: intent.checkoutUrl,
        isSandbox: intent.isSandbox,
        orderStatusUrl: `${env().publicApiUrl}/sites/order-status?reference=${encodeURIComponent(reference)}`,
        whatsappUrl: buildWhatsappUrl(reference),
        sandboxWarning:
          integration.environment === 'production' && intent.isSandbox
            ? 'Attention : cette commande est passée sur une clé de test YengaPay (isSandbox=true) — aucun argent réel ne sera encaissé.'
            : null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erreur lors de l'initialisation du paiement";
      await this.prisma.site_orders.update({
        where: { id: order.id },
        data: { payment_status: 'failed', updated_at: new Date() },
      });
      this.logger.warn(`Site checkout intent failed (${reference}): ${message}`);
      const statusCode = err instanceof YengaPayApiError && (err.statusCode === 401 || err.statusCode === 403) ? 400 : HttpStatus.BAD_GATEWAY;
      throw new HttpException(
        {
          success: false,
          code: 'YENGAPAY_INIT_FAILED',
          error: `Le paiement Mobile Money n'a pas pu démarrer : ${message}. Vous pouvez réessayer, payer à la livraison ou commander sur WhatsApp.`,
          orderStatusUrl: `${env().publicApiUrl}/sites/order-status?reference=${encodeURIComponent(reference)}`,
          whatsappUrl: buildWhatsappUrl(reference),
        },
        statusCode,
      );
    }
  }

  async getPublicOrderStatus(reference: string) {
    const ref = (reference || '').trim();
    if (!ref || ref.length > 80) {
      throw new HttpException({ success: false, error: 'Référence invalide.' }, HttpStatus.BAD_REQUEST);
    }
    const initial = await this.prisma.site_orders.findUnique({ where: { reference: ref } });
    if (!initial) {
      throw new HttpException({ success: false, error: 'Commande introuvable.' }, HttpStatus.NOT_FOUND);
    }
    if (initial.payment_status === 'pending' && initial.payment_method === 'mobile_money') {
      await this.reconcileSiteOrder(ref);
    }
    const order = await this.prisma.site_orders.findUnique({ where: { id: initial.id } });
    const bpRow = await this.prisma.site_blueprints.findUnique({ where: { project_id: initial.project_id } });
    let siteName = 'Boutique';
    try {
      const raw = (bpRow?.published ?? bpRow?.draft) as { brand?: { name?: string } } | null;
      if (raw?.brand?.name) siteName = raw.brand.name;
    } catch {
      // fallback
    }
    const items = Array.isArray(order?.items)
      ? (order!.items as Array<{ title?: string; quantity?: number; priceXof?: number }>).map((it) => ({
          title: String(it.title ?? 'Article'),
          quantity: Number(it.quantity ?? 1),
          priceXof: Number(it.priceXof ?? 0),
        }))
      : [];
    const digits = (order?.customer_phone ?? '').replace(/\D/g, '');
    const project = order
      ? await this.prisma.projects.findUnique({ where: { id: order.project_id }, select: { site_slug: true } })
      : null;
    const primaryDomain = order
      ? await this.prisma.project_domains.findFirst({
          where: { project_id: order.project_id, status: 'active' },
          orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
          select: { hostname: true, ssl_status: true },
        })
      : null;
    const base = env().publicApiUrl;
    const siteUrl = primaryDomain
      ? `${primaryDomain.ssl_status === 'local_http' ? 'http' : 'https'}://${primaryDomain.hostname}`
      : `${base}/sites/${project?.site_slug ?? order?.project_id}`;

    return {
      siteUrl,
      reference: order?.reference,
      siteName,
      status: order?.payment_status,
      fulfillmentStatus: order?.fulfillment_status,
      paymentMethod: order?.payment_method,
      amountXof: order?.amount_xof,
      subtotalXof: order?.subtotal_xof,
      deliveryFeeXof: order?.delivery_fee_xof,
      deliveryZone: order?.delivery_zone,
      deliveryMode: order?.delivery_mode,
      currency: 'XOF',
      items,
      receiptNumber: order?.receipt_number ?? null,
      isSandbox: order?.is_sandbox ?? null,
      paymentSource: order?.payment_source ?? null,
      paidAt: order?.paid_at ?? null,
      createdAt: order?.created_at,
      customerFirstName: (order?.customer_name ?? '').split(' ')[0] ?? '',
      phoneLastTwo: digits.slice(-2),
      maskedPhone: maskPhoneBf(order?.customer_phone),
    };
  }

  async applySiteOutcome(reference: string, outcome: PaymentOutcomeInput): Promise<{ matched: boolean; status: string | null; paidNow: boolean }> {
    const result = await this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "site_orders" WHERE "reference" = ${reference} FOR UPDATE
        `;
        if (locked.length === 0) return { matched: false, status: null, paidNow: false };
        const row = await tx.site_orders.findUnique({ where: { id: locked[0].id } });
        if (!row) return { matched: false, status: null, paidNow: false };

        if (row.payment_status === 'paid') {
          return { matched: true, status: 'paid', paidNow: false };
        }

        let nextStatus: string = outcome.status;
        if (nextStatus === 'paid') {
          const currencyOk = !outcome.currency || outcome.currency.toUpperCase() === 'XOF';
          if (!currencyOk || !paymentAmountMatches(row.amount_xof, outcome.grossAmount, outcome.netAmount)) {
            nextStatus = 'amount_mismatch';
            this.logger.error(
              `Site order ${reference} amount mismatch: expected ${row.amount_xof} XOF, got gross=${outcome.grossAmount} net=${outcome.netAmount} currency=${outcome.currency}`,
            );
          }
        }
        if (nextStatus === 'pending' && (row.payment_status === 'failed' || row.payment_status === 'cancelled')) {
          nextStatus = row.payment_status;
        }

        const now = new Date();
        const paidNow = nextStatus === 'paid' && row.payment_status !== 'paid';
        const receiptNumber = row.receipt_number ?? (nextStatus === 'paid' ? `REC-${reference.slice(-10)}` : null);

        await tx.site_orders.update({
          where: { id: row.id },
          data: {
            payment_status: nextStatus,
            fulfillment_status: paidNow && row.fulfillment_status === 'pending' ? 'confirmed' : row.fulfillment_status,
            paid_at: nextStatus === 'paid' ? row.paid_at ?? now : row.paid_at,
            payment_intent_id: row.payment_intent_id ?? (outcome.paymentIntentId || null),
            external_transaction_id: outcome.transId || row.external_transaction_id,
            payment_source: outcome.paymentSource || row.payment_source,
            operator_transaction_id: outcome.operatorTransactionId || row.operator_transaction_id,
            payment_fees_xof: outcome.fees !== undefined && outcome.fees !== null ? Math.round(outcome.fees) : row.payment_fees_xof,
            is_sandbox: outcome.isSandbox ?? row.is_sandbox,
            receipt_number: receiptNumber,
            updated_at: now,
          },
        });

        return { matched: true, status: nextStatus, paidNow };
      },
      { maxWait: 10_000, timeout: 20_000 },
    );

    if (result.paidNow) {
      const order = await this.prisma.site_orders.findUnique({ where: { reference } });
      const project = order
        ? await this.prisma.projects.findUnique({ where: { id: order.project_id }, select: { user_id: true, name: true } })
        : null;
      if (order && project) {
        await this.notifyMerchantNewOrder(project.user_id, order, project.name, true).catch(() => undefined);
      }
    }
    return result;
  }

  private async notifyMerchantNewOrder(
    merchantUserId: string,
    order: { reference: string; customer_name: string; customer_phone: string; amount_xof: number; payment_method: string; payment_status: string; delivery_zone: string | null; receipt_number: string | null; items: Prisma.JsonValue | null },
    siteLabel: string,
    isPaid: boolean,
  ): Promise<void> {
    if (!this.mail.configured) return;
    const user = await this.prisma.users.findUnique({ where: { id: merchantUserId }, select: { email: true } });
    if (!user?.email) return;
    const subject = isPaid
      ? `Paiement Mobile Money reçu — ${formatXof(order.amount_xof)} (${order.reference})`
      : `Nouvelle commande à la livraison — ${formatXof(order.amount_xof)} (${order.reference})`;
    const text = [
      `Boutique : ${siteLabel}`,
      `Référence : ${order.reference}`,
      order.receipt_number ? `Reçu : ${order.receipt_number}` : '',
      `Client : ${order.customer_name} — ${formatPhoneBfDisplay(order.customer_phone)}`,
      `Zone : ${order.delivery_zone ?? 'Retrait sur place'}`,
      `Montant : ${formatXof(order.amount_xof)}`,
      `Statut paiement : ${order.payment_status} (${order.payment_method})`,
    ].filter(Boolean).join('\n');
    await this.mail.sendMail({ to: user.email, subject, text });
  }

  async listMerchantOrders(userId: string, projectId: string, filter?: { status?: string; paymentStatus?: string }) {
    await this.assertProjectOwner(userId, projectId);
    const rows = await this.prisma.site_orders.findMany({
      where: {
        project_id: projectId,
        ...(filter?.paymentStatus && filter.paymentStatus !== 'all' ? { payment_status: filter.paymentStatus } : {}),
        ...(filter?.status && filter.status !== 'all' ? { fulfillment_status: filter.status } : {}),
      },
      orderBy: { created_at: 'desc' },
      take: 200,
    });
    const allForStats = await this.prisma.site_orders.findMany({
      where: { project_id: projectId, payment_status: 'paid' },
      select: { amount_xof: true, paid_at: true },
    });
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    return {
      currency: 'XOF',
      orders: rows.map((o) => ({ ...o, customer_phone_display: formatPhoneBfDisplay(o.customer_phone) })),
      stats: {
        paidCount: allForStats.length,
        paidRevenueXof: allForStats.reduce((s, o) => s + o.amount_xof, 0),
        todayRevenueXof: allForStats.filter((o) => o.paid_at && o.paid_at >= todayStart).reduce((s, o) => s + o.amount_xof, 0),
      },
    };
  }

  async updateMerchantOrder(
    userId: string,
    projectId: string,
    orderId: string,
    body: { fulfillmentStatus?: string; markPaid?: boolean; manualPaymentReference?: string },
  ) {
    await this.assertProjectOwner(userId, projectId);
    const order = await this.prisma.site_orders.findFirst({ where: { id: orderId, project_id: projectId } });
    if (!order) throw new HttpException({ success: false, error: 'Commande introuvable.' }, HttpStatus.NOT_FOUND);

    const allowedFulfillment = ['pending', 'confirmed', 'preparing', 'ready', 'delivering', 'delivered', 'cancelled'];
    if (body.fulfillmentStatus && !allowedFulfillment.includes(body.fulfillmentStatus)) {
      throw new HttpException({ success: false, error: 'Statut de livraison invalide.' }, HttpStatus.BAD_REQUEST);
    }

    let paymentStatus = order.payment_status;
    let paidAt = order.paid_at;
    let manualRef = order.manual_payment_reference;
    let receipt = order.receipt_number;
    if (body.markPaid === true) {
      if (!['pending', 'cod_due', 'failed', 'amount_mismatch', 'cancelled'].includes(order.payment_status)) {
        throw new HttpException({ success: false, error: `Commande déjà au statut ${order.payment_status}.` }, HttpStatus.CONFLICT);
      }
      paymentStatus = 'paid';
      paidAt = new Date();
      manualRef = (body.manualPaymentReference ?? '').trim().slice(0, 100) || null;
      receipt = receipt ?? `REC-${order.reference.slice(-10)}`;
    }

    return this.prisma.site_orders.update({
      where: { id: order.id },
      data: {
        payment_status: paymentStatus,
        paid_at: paidAt,
        manual_payment_reference: manualRef,
        receipt_number: receipt,
        fulfillment_status: body.fulfillmentStatus ?? (body.markPaid && order.fulfillment_status === 'pending' ? 'confirmed' : order.fulfillment_status),
        updated_at: new Date(),
      },
    });
  }

  async simulateSandboxPayment(userId: string, projectId: string, orderId: string) {
    await this.assertProjectOwner(userId, projectId);
    const order = await this.prisma.site_orders.findFirst({ where: { id: orderId, project_id: projectId } });
    if (!order) throw new HttpException({ success: false, error: 'Commande introuvable.' }, HttpStatus.NOT_FOUND);
    if (order.is_sandbox !== true) {
      throw new HttpException(
        { success: false, error: 'Simulation interdite : seules les commandes créées avec une clé YengaPay SANDBOX (isSandbox=true) peuvent être simulées.' },
        HttpStatus.FORBIDDEN,
      );
    }
    return this.applySiteOutcome(order.reference, {
      status: 'paid',
      paymentIntentId: order.payment_intent_id ?? undefined,
      grossAmount: order.amount_xof,
      netAmount: order.amount_xof,
      currency: 'XOF',
      paymentSource: 'OrangeMoneySandbox',
      transId: `SIM-${order.reference.slice(-8)}`,
      isSandbox: true,
    });
  }

  async createPublicSubmission(siteKey: string, body: Record<string, unknown>) {
    const project = await this.resolvePublicProject(siteKey);
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      return { ok: true, reference: 'IGNORED' };
    }
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    if (name.length < 2) throw new HttpException({ success: false, error: 'Veuillez saisir votre nom.' }, HttpStatus.BAD_REQUEST);
    const phone = normalizePhoneBf(body.phone);
    if (!phone) {
      throw new HttpException({ success: false, error: 'Numéro de téléphone invalide (ex. +226 70 12 34 56 ou 70 12 34 56).' }, HttpStatus.BAD_REQUEST);
    }
    const typeRaw = typeof body.type === 'string' ? body.type : 'lead';
    const type = ['lead', 'booking', 'quote', 'contact'].includes(typeRaw) ? typeRaw : 'lead';
    const reference = `MSG-BF-${randomBytes(8).toString('hex').toUpperCase()}`;
    const row = await this.prisma.site_submissions.create({
      data: {
        project_id: project.id,
        reference,
        type,
        name,
        phone,
        email: typeof body.email === 'string' && body.email.trim() ? body.email.trim().slice(0, 160) : null,
        service: typeof body.service === 'string' ? body.service.trim().slice(0, 120) : null,
        preferred_date: typeof body.preferredDate === 'string' ? body.preferredDate.trim().slice(0, 30) : null,
        preferred_time: typeof body.preferredTime === 'string' ? body.preferredTime.trim().slice(0, 30) : null,
        message: typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : null,
      },
    });

    const wa = normalizePhoneBf(typeof body.merchantWhatsapp === 'string' ? body.merchantWhatsapp : '') ?? null;
    void wa;
    return {
      ok: true,
      reference: row.reference,
      message: type === 'booking'
        ? `Demande de rendez-vous ${row.reference} enregistrée. Le prestataire vous contactera au ${formatPhoneBfDisplay(phone)}.`
        : `Message ${row.reference} envoyé. Nous vous recontacterons rapidement.`,
    };
  }

  async listMerchantSubmissions(userId: string, projectId: string) {
    await this.assertProjectOwner(userId, projectId);
    return this.prisma.site_submissions.findMany({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
      take: 200,
    });
  }

  async updateSubmissionStatus(userId: string, projectId: string, submissionId: string, status: string) {
    await this.assertProjectOwner(userId, projectId);
    if (!['new', 'contacted', 'confirmed', 'completed', 'cancelled'].includes(status)) {
      throw new HttpException({ success: false, error: 'Statut invalide.' }, HttpStatus.BAD_REQUEST);
    }
    const existing = await this.prisma.site_submissions.findFirst({ where: { id: submissionId, project_id: projectId } });
    if (!existing) throw new HttpException({ success: false, error: 'Demande introuvable.' }, HttpStatus.NOT_FOUND);
    return this.prisma.site_submissions.update({ where: { id: submissionId }, data: { status, updated_at: new Date() } });
  }

  decryptWebhookSecretForOrder(reference: string): Promise<{ orderId: string; projectId: string; secret: string | null; yengapayProjectId: string } | null> {
    return this.findMerchantSecretByOrderReference(reference);
  }

  private async findMerchantSecretByOrderReference(reference: string) {
    const order = await this.prisma.site_orders.findUnique({ where: { reference } });
    if (!order) return null;
    const integration = await this.prisma.project_payment_integrations.findUnique({ where: { project_id: order.project_id } });
    if (!integration) return { orderId: order.id, projectId: order.project_id, secret: null, yengapayProjectId: '' };
    return {
      orderId: order.id,
      projectId: order.project_id,
      secret: integration.webhook_secret_enc ? this.encryption.decrypt(integration.webhook_secret_enc) : null,
      yengapayProjectId: integration.yengapay_project_id,
    };
  }

  async getMerchantWhatsappLink(userId: string, projectId: string, orderId: string, customMessage?: string) {
    await this.assertProjectOwner(userId, projectId);
    const order = await this.prisma.site_orders.findFirst({ where: { id: orderId, project_id: projectId } });
    if (!order) throw new HttpException({ success: false, error: 'Commande introuvable.' }, HttpStatus.NOT_FOUND);
    const phone = normalizePhoneBf(order.customer_phone);
    if (!phone) return { url: null };
    const message = customMessage?.trim() || `Bonjour ${order.customer_name}, concernant votre commande ${order.reference} (${formatXof(order.amount_xof)}) : `;
    return { url: `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(message)}` };
  }
}
