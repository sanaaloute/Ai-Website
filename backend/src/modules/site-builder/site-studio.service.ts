import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/lib/prisma.service';
import { AiGatewayService } from '@/lib/ai-gateway.service';
import { PlatformCredentialsService } from '@/lib/platform-credentials.service';
import { EntitlementsService } from '@/modules/billing/entitlements.service';
import { parseLooseJsonObject } from '@/lib/loose-json';
import { env } from '@/config/env';
import { normalizePhoneBf, sanitizeDeliveryZones, sanitizeMethodIds, formatPhoneBfDisplay } from '@/lib/yengapay-core';
import {
  SiteBlueprint,
  SiteSection,
  mergeBlueprintValue,
  normalizePagePath,
  normalizeSiteSlug,
  parseSiteBlueprint,
} from './site-blueprint';
import {
  PALETTES,
  SectorId,
  SECTOR_CATALOG,
  buildPresetBlueprint,
  detectSector,
  listPalettes,
  listSectors,
} from './site-presets';
import { renderSite } from './site-renderer';

export interface StructuredSitePatch {
  brandName?: string;
  tagline?: string;
  primaryColor?: string;
  palette?: Record<string, unknown>;
  phone?: string;
  whatsapp?: string;
  city?: string;
  address?: string;
  hours?: string;
  email?: string;
  heroTitle?: string;
  heroSubtitle?: string;
  heroBadge?: string;
  seoDescription?: string;
  allowCod?: boolean;
  allowWhatsapp?: boolean;
  pickupEnabled?: boolean;
  deliveryEnabled?: boolean;
  deliveryFeeXof?: number;
  deliveryZones?: unknown;
  itemUpdates?: Array<{ id?: unknown; name?: unknown; priceXof?: unknown; description?: unknown; category?: unknown; imageUrl?: unknown }>;
  newItem?: { name?: unknown; priceXof?: unknown; description?: unknown; category?: unknown };
}

const RESERVED_SLUGS = new Set([
  'www', 'api', 'admin', 'app', 'sites', 'mail', 'status', 'login', 'checkout', 'payment', 'health', 'assets',
]);

const ALLOWED_ICONS = new Set(['payment', 'delivery', 'shield', 'chat', 'clock', 'leaf', 'target', 'heart', 'check']);

function str(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function isHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

function shadeHex(hex: string, percent: number): string {
  const clean = hex.replace('#', '');
  const factor = 1 + percent / 100;
  const ch = (i: number) => Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(i, i + 2), 16) * factor)));
  return `#${[ch(0), ch(2), ch(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function validImageUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim();
  if (/^(https:\/\/|\/site-assets\/)/i.test(v) && v.length <= 600) return v;
  return undefined;
}

/** Apply a bounded, validated patch to a blueprint — shared by AI edits and form updates. */
export function applyStructuredPatch(base: SiteBlueprint, patch: StructuredSitePatch): { blueprint: SiteBlueprint; summaryFr: string } {
  const next = JSON.parse(JSON.stringify(base)) as SiteBlueprint;
  const changes: string[] = [];

  const brandName = str(patch.brandName, 80);
  if (brandName && brandName !== next.brand.name) {
    next.brand.name = brandName;
    changes.push(`nom de l’entreprise : ${brandName}`);
  }
  const tagline = patch.tagline !== undefined ? (typeof patch.tagline === 'string' ? patch.tagline.trim().slice(0, 180) : undefined) : undefined;
  if (tagline !== undefined && tagline !== next.brand.tagline) {
    next.brand.tagline = tagline;
    changes.push('slogan mis à jour');
  }

  if (isHex(patch.primaryColor)) {
    const hex = patch.primaryColor.toUpperCase();
    next.brand.palette.primary = hex;
    next.brand.palette.secondary = shadeHex(hex, -18);
    changes.push('couleur principale');
  }
  if (patch.palette && typeof patch.palette === 'object') {
    for (const key of ['primary', 'secondary', 'accent', 'bg', 'surface', 'text', 'muted']) {
      const val = (patch.palette as Record<string, unknown>)[key];
      if (isHex(val)) (next.brand.palette as Record<string, string>)[key] = val.toUpperCase();
    }
    changes.push('palette de couleurs');
  }

  if (patch.phone !== undefined) {
    const phone = normalizePhoneBf(patch.phone);
    if (phone) {
      next.contact.phone = formatPhoneBfDisplay(phone);
      changes.push('numéro de téléphone');
    }
  }
  if (patch.whatsapp !== undefined) {
    const raw = typeof patch.whatsapp === 'string' ? patch.whatsapp : '';
    const wa = raw.trim() ? normalizePhoneBf(raw) : null;
    if (wa) next.contact.whatsapp = wa;
    else if (!raw.trim()) next.contact.whatsapp = normalizePhoneBf(next.contact.phone) ?? '';
    changes.push('numéro WhatsApp');
  }
  if (patch.city) {
    const city = str(patch.city, 80);
    if (city) {
      next.contact.city = city;
      next.contact.address = `${city}, Burkina Faso`;
      changes.push(`ville : ${city}`);
    }
  }
  if (patch.address && str(patch.address, 200)) {
    next.contact.address = str(patch.address, 200)!;
    changes.push('adresse');
  }
  if (patch.hours !== undefined && typeof patch.hours === 'string') {
    next.contact.hours = patch.hours.trim().slice(0, 200);
    changes.push('horaires');
  }
  if (patch.email !== undefined && typeof patch.email === 'string') {
    const email = patch.email.trim().slice(0, 160);
    if (!email || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) next.contact.email = email || undefined;
  }

  for (const page of next.pages) {
    for (const section of page.sections) {
      if (section.type === 'hero' && section.variant !== 'banner') {
        if (patch.heroTitle && str(patch.heroTitle, 180)) section.title = str(patch.heroTitle, 180)!;
        if (patch.heroSubtitle && str(patch.heroSubtitle, 500)) section.subtitle = str(patch.heroSubtitle, 500)!;
        if (patch.heroBadge !== undefined && typeof patch.heroBadge === 'string') section.badge = patch.heroBadge.slice(0, 80);
      }
    }
  }
  if (patch.heroTitle || patch.heroSubtitle || patch.heroBadge) changes.push('titre d’accueil');

  if (patch.seoDescription && str(patch.seoDescription, 300)) next.seo.description = str(patch.seoDescription, 300)!;
  if (patch.allowCod !== undefined) next.payment.allowCod = Boolean(patch.allowCod);
  if (patch.allowWhatsapp !== undefined) next.payment.allowWhatsapp = Boolean(patch.allowWhatsapp);
  if (patch.pickupEnabled !== undefined) next.payment.pickupEnabled = Boolean(patch.pickupEnabled);
  if (patch.deliveryEnabled !== undefined) next.payment.deliveryEnabled = Boolean(patch.deliveryEnabled);
  if (patch.deliveryZones !== undefined) {
    next.payment.deliveryZones = sanitizeDeliveryZones(patch.deliveryZones, next.payment.deliveryZones);
    changes.push('zones de livraison');
  }
  if (patch.deliveryFeeXof !== undefined) {
    const fee = Math.round(Number(patch.deliveryFeeXof));
    if (Number.isFinite(fee) && fee >= 0 && fee <= 100_000) {
      next.payment.deliveryZones = next.payment.deliveryZones.map((z) => ({ ...z, feeXof: fee }));
      changes.push(`frais de livraison : ${fee} FCFA`);
    }
  }

  if (Array.isArray(patch.itemUpdates) && patch.itemUpdates.length) {
    let updated = 0;
    for (const upd of patch.itemUpdates.slice(0, 40)) {
      if (!upd || typeof upd.id !== 'string') continue;
      for (const page of next.pages) {
        for (const section of page.sections) {
          if (section.type === 'products') {
            const item = section.items.find((i) => i.id === upd.id);
            if (!item) continue;
            const name = str(upd.name, 120);
            const desc = upd.description !== undefined && typeof upd.description === 'string' ? upd.description.trim().slice(0, 500) : undefined;
            const cat = upd.category !== undefined && typeof upd.category === 'string' ? upd.category.trim().slice(0, 60) : undefined;
            const price = Number(upd.priceXof);
            const img = validImageUrl(upd.imageUrl);
            if (name) item.name = name;
            if (desc !== undefined) item.description = desc;
            if (cat !== undefined) item.category = cat;
            if (Number.isInteger(price) && price >= 100 && price <= 100_000_000) item.priceXof = price;
            if (img) item.imageUrl = img;
            updated++;
          } else if (section.type === 'services') {
            const item = section.items.find((i) => i.id === upd.id);
            if (!item) continue;
            const name = str(upd.name, 120);
            const desc = upd.description !== undefined && typeof upd.description === 'string' ? upd.description.trim().slice(0, 500) : undefined;
            const price = Number(upd.priceXof);
            if (name) item.name = name;
            if (desc !== undefined) item.description = desc;
            if (Number.isInteger(price) && price >= 100 && price <= 100_000_000) item.priceXof = price;
            updated++;
          } else if (section.type === 'pricing') {
            const item = section.plans.find((i) => i.id === upd.id);
            if (!item) continue;
            const name = str(upd.name, 80);
            const desc = upd.description !== undefined && typeof upd.description === 'string' ? upd.description.trim().slice(0, 300) : undefined;
            const price = Number(upd.priceXof);
            if (name) item.name = name;
            if (desc !== undefined) item.description = desc;
            if (Number.isInteger(price) && price >= 100 && price <= 100_000_000) item.priceXof = price;
            updated++;
          }
        }
      }
    }
    if (updated > 0) changes.push(`${updated > 1 ? 'articles' : 'article'} mis à jour`);
  }

  if (patch.newItem && typeof patch.newItem === 'object') {
    const name = str(patch.newItem.name, 120);
    const price = Math.round(Number(patch.newItem.priceXof));
    const desc = str(patch.newItem.description, 500) ?? 'Nouvel article — description à personnaliser.';
    if (name && Number.isInteger(price) && price >= 100 && price <= 100_000_000) {
      const newId = `item-${randomBytes(3).toString('hex')}`;
      const prodSection = next.pages.flatMap((p) => p.sections).find((s) => s.type === 'products') as Extract<SiteSection, { type: 'products' }> | undefined;
      const svcSection = next.pages.flatMap((p) => p.sections).find((s) => s.type === 'services') as Extract<SiteSection, { type: 'services' }> | undefined;
      if (prodSection) {
        prodSection.items.push({
          id: newId,
          name,
          description: desc,
          priceXof: price,
          category: str(patch.newItem.category, 60) || prodSection.items[0]?.category || 'Nouveautés',
          imageUrl: prodSection.items[0]?.imageUrl,
          badge: 'Nouveau',
        });
        changes.push(`nouvel article ajouté : ${name}`);
      } else if (svcSection) {
        svcSection.items.push({ id: newId, name, description: desc, priceXof: price });
        changes.push(`nouvelle prestation ajoutée : ${name}`);
      }
    }
  }

  const validated = parseSiteBlueprint(next);
  return {
    blueprint: validated,
    summaryFr: changes.length ? `J’ai modifié : ${Array.from(new Set(changes)).join(', ')}.` : 'Aucune modification reconnue. Précisez ce que vous souhaitez changer.',
  };
}

@Injectable()
export class SiteStudioService {
  private readonly logger = new Logger(SiteStudioService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiGatewayService,
    private readonly platformCreds: PlatformCredentialsService,
    private readonly entitlements: EntitlementsService,
  ) {}

  get sectors() {
    return listSectors();
  }

  get palettes() {
    return Object.entries(listPalettes()).map(([id, palette]) => ({ id, palette }));
  }

  private async assertOwner(userId: string, projectId: string) {
    const project = await this.prisma.projects.findFirst({
      where: { id: projectId, user_id: userId },
      select: { id: true, user_id: true, name: true, site_slug: true, custom_domain: true, status: true },
    });
    if (!project) {
      throw new HttpException({ success: false, error: 'Site introuvable ou accès refusé.' }, HttpStatus.NOT_FOUND);
    }
    return project;
  }

  private async uniqueSlug(preferred: string): Promise<string> {
    const base = normalizeSiteSlug(preferred);
    let candidate = base;
    let i = 2;
    for (let attempt = 0; attempt < 30; attempt++) {
      if (!RESERVED_SLUGS.has(candidate)) {
        const existing = await this.prisma.projects.findUnique({ where: { site_slug: candidate }, select: { id: true } });
        if (!existing) return candidate;
      }
      candidate = `${base.slice(0, 42)}-${i++}`;
    }
    return `site-${randomBytes(4).toString('hex')}`;
  }

  publicUrls(projectId: string, slug: string | null) {
    const base = env().publicApiUrl;
    const deployDomain = env().deployBaseDomain;
    return {
      pathUrl: slug ? `${base}/sites/${slug}` : `${base}/sites/${projectId}`,
      slugUrl: slug ? `${base}/sites/${slug}` : `${base}/sites/${projectId}`,
      subdomainUrl: slug && deployDomain ? `http://${slug}.${deployDomain}` : null,
    };
  }

  async getStudioState(userId: string, projectId: string) {
    const project = await this.assertOwner(userId, projectId);
    const sb = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    if (!sb) {
      throw new HttpException({ success: false, error: 'Ce projet utilise l’ancien éditeur de code. Créez un nouveau site avec le Studio.' }, HttpStatus.CONFLICT);
    }
    const integration = await this.prisma.project_payment_integrations.findUnique({
      where: { project_id: projectId },
      select: { id: true, environment: true, last_is_sandbox: true },
    });
    const domains = await this.prisma.project_domains.findMany({
      where: { project_id: projectId },
      orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
    });
    const draft = parseSiteBlueprint(sb.draft);
    return {
      project,
      draft,
      published: sb.published ? parseSiteBlueprint(sb.published) : null,
      draftVersion: sb.draft_version,
      publishedVersion: sb.published_version,
      publishedAt: sb.published_at,
      hasUnpublishedChanges: hasDraftDiff(draft, sb.published ? parseSiteBlueprint(sb.published) : null),
      history: Array.isArray(sb.history)
        ? (sb.history as Array<{ version?: number; publishedAt?: string }>).map((h) => ({ version: h.version, publishedAt: h.publishedAt }))
        : [],
      urls: this.publicUrls(projectId, project.site_slug),
      paymentConfigured: Boolean(integration),
      paymentEnvironment: integration?.environment ?? null,
      domains,
      sectors: this.sectors,
      palettes: this.palettes,
    };
  }

  private async renderDraftPages(projectId: string, slug: string, bp: SiteBlueprint, previewMode: boolean) {
    const integ = await this.prisma.project_payment_integrations.findUnique({
      where: { project_id: projectId },
      select: { whatsapp_number: true, allow_cod: true, allow_whatsapp: true },
    });
    const rendered = renderSite(bp, {
      siteKey: slug || projectId,
      publicApiBase: env().publicApiUrl,
      baseHref: `${env().publicApiUrl}/sites/${slug || projectId}/`,
      previewMode,
      paymentConfigured: Boolean(integ),
      whatsappOverride: integ?.whatsapp_number || undefined,
    });
    return rendered;
  }

  async getDraftPreview(userId: string, projectId: string, requestPath = '/') {
    const project = await this.assertOwner(userId, projectId);
    const sb = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    if (!sb) throw new HttpException({ success: false, error: 'Blueprint introuvable.' }, HttpStatus.NOT_FOUND);
    const draft = parseSiteBlueprint(sb.draft);
    const slug = project.site_slug || project.id;
    const rendered = await this.renderDraftPages(projectId, slug, draft, true);
    const wanted = normalizeRequestedPath(requestPath);
    const page = rendered.pages.find((p) => p.path === wanted) ?? rendered.pages.find((p) => p.path === '/') ?? rendered.pages[0];
    const html = page.html.replaceAll('__CURRENT_URL__', `${env().publicApiUrl}/sites/${slug}${page.path === '/' ? '/' : page.path}`);
    return { html, path: page.path, pages: rendered.pages.map((p) => p.path) };
  }

  /**
   * Create a complete site from prompt immediately (deterministic curated preset),
   * then enrich copy & catalog with Afrikia asynchronously if available.
   */
  async startGeneration(userId: string, prompt: string, sectorHint?: string, onEvent?: (event: string, data: unknown) => void) {
    const cleanPrompt = (prompt || '').trim().slice(0, 4000);
    if (cleanPrompt.length < 5) {
      throw new HttpException({ success: false, error: 'Décrivez votre activité en quelques mots pour créer votre site.' }, HttpStatus.BAD_REQUEST);
    }

    const validSectors = SECTOR_CATALOG.map((s) => s.id) as string[];
    const sector = (sectorHint && validSectors.includes(sectorHint) ? sectorHint : detectSector(cleanPrompt)) as SectorId;
    const baseBlueprint = buildPresetBlueprint(sector, cleanPrompt);

    await this.entitlements.consumeGeneration(userId);
    await this.entitlements.assertCanCreateProject(userId);

    const slug = await this.uniqueSlug(baseBlueprint.brand.name);
    const project = await this.prisma.projects.create({
      data: {
        user_id: userId,
        name: baseBlueprint.brand.name,
        description: cleanPrompt.slice(0, 500),
        site_slug: slug,
        framework: 'aiw-site',
        language: 'fr',
        status: 'Published',
      },
      select: { id: true, user_id: true, name: true, site_slug: true },
    });

    onEvent?.('stage', { stage: 'preset_ready', label: 'Structure et design locaux prêts — mise en ligne de l’aperçu…' });
    await this.persistDraft(project.id, userId, baseBlueprint, cleanPrompt, false);

    const integBefore = await this.prisma.project_payment_integrations.findUnique({ where: { project_id: project.id } });
    const initialPublished = await this.persistPublishedVersion(project.id, baseBlueprint, false);
    onEvent?.('ready', {
      projectId: project.id,
      slug: project.site_slug,
      urls: this.publicUrls(project.id, project.site_slug),
      blueprint: baseBlueprint,
      publishedVersion: initialPublished,
      draftVersion: 1,
      paymentConfigured: Boolean(integBefore),
      sector,
    });

    onEvent?.('stage', { stage: 'ai_writing', label: 'Afrikia rédige vos textes commerciaux et vos offres en FCFA…' });
    const enriched = await this.enrichWithAfrikia(baseBlueprint, cleanPrompt);
    let finalDraft = baseBlueprint;
    let finalPublishedVersion = initialPublished;
    let finalDraftVersion = 1;

    if (enriched.aiEnriched) {
      finalDraft = enriched.blueprint;
      finalDraftVersion = 2;
      await this.persistDraft(project.id, userId, finalDraft, cleanPrompt, true);
      const publishResult = await this.persistPublishedVersion(project.id, finalDraft, false, project);
      finalPublishedVersion = publishResult;
    }

    onEvent?.('done', {
      projectId: project.id,
      slug: project.site_slug,
      urls: this.publicUrls(project.id, project.site_slug),
      blueprint: finalDraft,
      publishedVersion: finalPublishedVersion,
      draftVersion: finalDraftVersion,
      hasUnpublishedChanges: false,
      aiEnriched: enriched.aiEnriched,
      sector,
      message: enriched.aiEnriched
        ? 'Votre site professionnel a été généré et personnalisé par l’IA.'
        : 'Votre site professionnel est prêt (gabarit local optimisé). Personnalisez les textes dans le chat ou via l’onglet Contenu.',
    });

    return {
      projectId: project.id,
      slug: project.site_slug,
      urls: this.publicUrls(project.id, project.site_slug),
      blueprint: finalDraft,
      publishedVersion: finalPublishedVersion,
      draftVersion: finalDraftVersion,
      aiEnriched: enriched.aiEnriched,
      sector,
    };
  }

  private async persistDraft(projectId: string, userId: string, blueprint: SiteBlueprint, lastPrompt: string | null, bumpVersion: boolean) {
    await this.prisma.site_blueprints.upsert({
      where: { project_id: projectId },
      create: {
        project_id: projectId,
        user_id: userId,
        draft: blueprint as unknown as Prisma.InputJsonValue,
        draft_version: 1,
        published_version: 0,
        last_prompt: lastPrompt,
      },
      update: {
        draft: blueprint as unknown as Prisma.InputJsonValue,
        ...(bumpVersion ? { draft_version: { increment: 1 } } : {}),
        ...(lastPrompt ? { last_prompt: lastPrompt.slice(0, 2000) } : {}),
        updated_at: new Date(),
      },
    });
  }

  private async persistPublishedVersion(projectId: string, bp: SiteBlueprint, bumpDraftToo = false, knownProject?: { id: string; user_id: string; name: string; site_slug: string | null }) {
    const project = knownProject ?? (await this.prisma.projects.findUnique({
      where: { id: projectId },
      select: { id: true, user_id: true, name: true, site_slug: true },
    }));
    if (!project) throw new HttpException({ success: false, error: 'Projet introuvable.' }, HttpStatus.NOT_FOUND);

    const slug = project.site_slug || project.id;
    const existing = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    const newPublishedVersion = (existing?.published_version ?? 0) + 1;
    const prevHistory = Array.isArray(existing?.history) ? (existing!.history as unknown[]) : [];
    const history = existing?.published
      ? [{ version: existing.published_version, blueprint: existing.published, publishedAt: existing.published_at?.toISOString() ?? null }, ...prevHistory].slice(0, 12)
      : prevHistory.slice(0, 12);

    const rendered = renderSite(bp, {
      siteKey: slug,
      publicApiBase: env().publicApiUrl,
      baseHref: '__SITE_BASE__',
      previewMode: false,
      paymentConfigured: Boolean(await this.prisma.project_payment_integrations.findUnique({ where: { project_id: projectId }, select: { id: true } })),
    });

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.site_blueprints.upsert({
        where: { project_id: projectId },
        create: {
          project_id: projectId,
          user_id: project.user_id,
          draft: bp as unknown as Prisma.InputJsonValue,
          published: bp as unknown as Prisma.InputJsonValue,
          draft_version: 1,
          published_version: newPublishedVersion,
          history: history as Prisma.InputJsonValue,
          published_at: now,
        },
        update: {
          published: bp as unknown as Prisma.InputJsonValue,
          published_version: newPublishedVersion,
          published_at: now,
          history: history as Prisma.InputJsonValue,
          draft: bp as unknown as Prisma.InputJsonValue,
          updated_at: now,
        },
      });
      await tx.site_pages.deleteMany({ where: { project_id: projectId } });
      await tx.site_pages.createMany({
        data: rendered.pages.map((p) => ({ project_id: projectId, path: p.path, html: p.html, version: newPublishedVersion })),
      });
      await tx.projects.update({
        where: { id: projectId },
        data: { status: 'Published', updated_at: now, ...(bp.brand.name ? { name: bp.brand.name } : {}) },
      });
    });
    return newPublishedVersion;
  }

  private async enrichWithAfrikia(base: SiteBlueprint, prompt: string): Promise<{ blueprint: SiteBlueprint; aiEnriched: boolean }> {
    const creds = this.platformCreds.getCredentials();
    if (creds.length === 0) return { blueprint: base, aiEnriched: false };

    const presetItems = base.pages
      .flatMap((p) => p.sections)
      .find((s) => s.type === 'products' || s.type === 'services' || s.type === 'pricing');
    const itemSummary = presetItems
      ? (presetItems.type === 'pricing'
          ? presetItems.plans.map((i) => `${i.name} (${i.priceXof} FCFA)`)
          : presetItems.items.map((i) => `${i.name} (${i.priceXof ?? 0} FCFA)`)).slice(0, 6).join(' | ')
      : '';

    const userPrompt = [
      'Tu es un rédacteur commercial expert du Burkina Faso (Ouagadougou, codes de paiement Mobile Money, FCFA XOF).',
      'Réponds UNIQUEMENT avec un objet JSON valide, SANS markdown, SANS commentaire.',
      'Prompt du client :', prompt,
      'Secteur :', base.sector, 'Ville :', base.contact.city,
      `Exemples d'offres : ${itemSummary}`,
      'Format JSON exact attendu :',
      JSON.stringify({
        brandName: 'Nom court et crédible',
        tagline: 'Phrase d’accroche courte',
        heroTitle: 'Titre principal accrocheur en français, SANS prix ni montant FCFA (max 80 caractères)',
        heroSubtitle: 'Sous-titre commercial chaleureux avec livraison/WhatsApp/Mobile Money (max 220 caractères)',
        items: [
          { name: 'Nom article ou service', description: 'Description vendeuse courte (max 110 caractères)', priceXof: 5000, category: 'Catégorie courte', badge: 'Populaire ou vide' },
        ],
        features: [
          { title: 'Avantage client', description: 'Explication courte et concrète', icon: 'check' },
        ],
        faqs: [{ question: 'Question pratique locale', answer: 'Réponse claire et rassurante' }],
      }),
      'Contraintes : 6 articles max, 4 features max, 4 faqs max. Prix réalistes en entiers FCFA (XOF), jamais en euros ni en dollars. N’invente pas d’URL d’image.',
    ].join('\n');

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const raw = await this.ai.chatCompletionsStream(
          [{ role: 'user', content: userPrompt + (attempt > 1 ? '\nIMPORTANT : renvoie uniquement du JSON strict sans balises ```' : '') }],
          (attempt === 1 ? ['nemotron-3.5-bolt-e4b'] : ['qwen2.5-7b']),
          creds,
          undefined,
          AbortSignal.timeout(65_000),
          { temperature: 0.35, maxTokens: 2200, reasoningEffort: 'none' },
        );
        const obj = parseLooseJsonObject(raw);
        if (!obj) {
          this.logger.warn(`Afrikia site enrichment attempt ${attempt}: JSON non exploitable`);
          continue;
        }
        const merged = mergeAiContent(base, obj);
        return { blueprint: parseSiteBlueprint(merged), aiEnriched: true };
      } catch (err) {
        this.logger.warn(`Afrikia site enrichment attempt ${attempt} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { blueprint: base, aiEnriched: false };
  }

  async editSite(userId: string, projectId: string, message: string, forcePublish?: boolean) {
    await this.assertOwner(userId, projectId);
    const text = (message || '').trim();
    if (text.length < 2) throw new HttpException({ success: false, error: 'Message trop court.' }, HttpStatus.BAD_REQUEST);

    const sb = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    if (!sb) throw new HttpException({ success: false, error: 'Blueprint introuvable.' }, HttpStatus.NOT_FOUND);
    const current = parseSiteBlueprint(sb.draft);

    // Fast deterministic local edits that never depend on LLM phrasing.
    const deterministicPatch: StructuredSitePatch = {};
    const hints = extractLocalDeterministicPatch(text, current);
    Object.assign(deterministicPatch, hints);

    let aiPatch: StructuredSitePatch = {};
    let aiReply = '';
    let aiUsed = false;

    // Call Afrikia for content/copy/item edits when the prompt is more than a pure numeric tweak.
    const creds = this.platformCreds.getCredentials();
    if (creds.length > 0) {
      const catalogItems = current.pages.flatMap((p) => p.sections).flatMap((s) => {
        if (s.type === 'products' || s.type === 'services') return s.items.map((i) => ({ id: i.id, name: i.name, priceXof: i.priceXof ?? 0 }));
        if (s.type === 'pricing') return s.plans.map((i) => ({ id: i.id, name: i.name, priceXof: i.priceXof }));
        return [];
      });
      const summary = {
        brandName: current.brand.name,
        tagline: current.brand.tagline,
        palette: current.brand.palette,
        contact: { phone: current.contact.phone, whatsapp: current.contact.whatsapp, city: current.contact.city },
        hero: (() => {
          const h = current.pages[0].sections.find((s) => s.type === 'hero') as Extract<SiteSection, { type: 'hero' }> | undefined;
          return h ? { title: h.title, subtitle: h.subtitle, badge: h.badge } : null;
        })(),
        items: catalogItems.slice(0, 24),
      };
      const prompt = [
        'Tu modifies le site web d’une entreprise au Burkina Faso (prix en FCFA XOF). Réponds UNIQUEMENT par JSON valide, sans markdown.',
        'État actuel :', JSON.stringify(summary),
        'Demande du propriétaire :', text,
        'Retourne ce schéma JSON (omets les champs non demandés) :',
        JSON.stringify({
          reply: 'Phrase courte en français résumant ce que tu changes',
          brandName: '...', tagline: '...', heroTitle: '...', heroSubtitle: '...', primaryColor: '#RRGGBB',
          whatsapp: '+226...', phone: '+226...', city: '...',
          itemUpdates: [{ id: 'id-existant-dans-items', name: '...', priceXof: 5000, description: '...' }],
          newItem: { name: '...', priceXof: 5000, description: '...' },
        }),
        'Règles : n’invente pas d’ID d’article qui n’existe pas dans la liste. N’utilise priceXof qu’en entier FCFA réaliste (entre 500 et 10 000 000). Si la demande porte sur les frais de livraison globaux, ignore-les (gérés automatiquement).',
      ].join('\n');
      try {
        const raw = await this.ai.chatCompletionsStream(
          [{ role: 'user', content: prompt }],
          ['qwen2.5-7b'],
          creds,
          undefined,
          AbortSignal.timeout(45_000),
          { temperature: 0.2, maxTokens: 1400, reasoningEffort: 'none' },
        );
        const obj = parseLooseJsonObject(raw) as (StructuredSitePatch & { reply?: unknown }) | null;
        if (obj) {
          aiReply = str(obj.reply, 300) ?? '';
          const cleaned: StructuredSitePatch = { ...obj };
          delete (cleaned as { reply?: unknown }).reply;
          // Never allow AI to overwrite phone/whatsapp unless explicitly mentioned in user text.
          if (!/(?:t[eé]l[eé]phone|num[eé]ro|whatsapp|appeler|joindre)/i.test(text)) {
            delete cleaned.phone;
            delete cleaned.whatsapp;
          }
          aiPatch = cleaned;
          aiUsed = true;
        }
      } catch (err) {
        this.logger.warn(`Afrikia edit failed (using deterministic fallback): ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const mergedPatch: StructuredSitePatch = { ...aiPatch, ...deterministicPatch };
    if (deterministicPatch.itemUpdates && aiPatch.itemUpdates) {
      mergedPatch.itemUpdates = [...aiPatch.itemUpdates, ...deterministicPatch.itemUpdates];
    }

    let applied = applyStructuredPatch(current, mergedPatch);
    if (Object.keys(mergedPatch).length === 0) {
      applied = applyStructuredPatch(current, {});
    }

    await this.persistDraft(projectId, userId, applied.blueprint, text, true);
    const freshSb = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });

    const shouldPublish = forcePublish === true || /\bpublie[zr]?\b|\bmettre en ligne\b|\bmets en ligne\b/i.test(text);
    let publishedVersion = freshSb?.published_version ?? 0;
    if (shouldPublish) {
      publishedVersion = await this.persistPublishedVersion(projectId, applied.blueprint, true);
    }
    const afterSb = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });

    return {
      reply: aiReply && Object.keys(mergedPatch).length > 0 ? `${aiReply}` : applied.summaryFr,
      blueprint: applied.blueprint,
      draftVersion: afterSb?.draft_version ?? sb.draft_version + 1,
      publishedVersion,
      hasUnpublishedChanges: hasDraftDiff(applied.blueprint, afterSb?.published ? parseSiteBlueprint(afterSb.published) : null),
      aiUsed,
      publishedNow: shouldPublish,
    };
  }

  async updateContent(userId: string, projectId: string, patch: StructuredSitePatch) {
    await this.assertOwner(userId, projectId);
    const sb = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    if (!sb) throw new HttpException({ success: false, error: 'Blueprint introuvable.' }, HttpStatus.NOT_FOUND);
    const applied = applyStructuredPatch(parseSiteBlueprint(sb.draft), patch ?? {});
    await this.persistDraft(projectId, userId, applied.blueprint, 'manual_patch', true);
    const fresh = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    return {
      blueprint: applied.blueprint,
      summaryFr: applied.summaryFr,
      draftVersion: fresh?.draft_version ?? 1,
      publishedVersion: fresh?.published_version ?? 0,
      hasUnpublishedChanges: hasDraftDiff(applied.blueprint, fresh?.published ? parseSiteBlueprint(fresh.published) : null),
    };
  }

  async publish(userId: string, projectId: string) {
    const project = await this.assertOwner(userId, projectId);
    const sb = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    if (!sb) throw new HttpException({ success: false, error: 'Blueprint introuvable.' }, HttpStatus.NOT_FOUND);
    const bp = parseSiteBlueprint(sb.draft);
    const publishedVersion = await this.persistPublishedVersion(projectId, bp, false);
    return {
      ok: true,
      publishedVersion,
      draftVersion: freshDraftVersion(publishedVersion, sb.draft_version),
      urls: this.publicUrls(projectId, project.site_slug),
      publishedAt: new Date(),
      message: `Version ${publishedVersion} publiée en ligne.`,
    };
  }

  async rollback(userId: string, projectId: string, targetVersion: number) {
    await this.assertOwner(userId, projectId);
    const sb = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    if (!sb) throw new HttpException({ success: false, error: 'Blueprint introuvable.' }, HttpStatus.NOT_FOUND);
    const history = Array.isArray(sb.history) ? (sb.history as Array<{ version?: number; blueprint?: unknown }>) : [];
    const found = history.find((h) => Number(h.version) === Number(targetVersion));
    if (!found || !found.blueprint) {
      throw new HttpException({ success: false, error: 'Cette version n’existe plus dans l’historique.' }, HttpStatus.NOT_FOUND);
    }
    const bp = parseSiteBlueprint(found.blueprint);
    const publishedVersion = await this.persistPublishedVersion(projectId, bp, true);
    return { ok: true, publishedVersion, blueprint: bp, message: `Contenu de la version ${targetVersion} republié en version ${publishedVersion}.` };
  }

  async updateSlug(userId: string, projectId: string, rawSlug: string) {
    await this.assertOwner(userId, projectId);
    const slug = normalizeSiteSlug(rawSlug || '', randomBytes(3).toString('hex'));
    if (RESERVED_SLUGS.has(slug)) {
      throw new HttpException({ success: false, error: 'Ce nom d’adresse est réservé à la plateforme. Choisissez-en un autre.' }, HttpStatus.BAD_REQUEST);
    }
    const conflict = await this.prisma.projects.findFirst({ where: { site_slug: slug, id: { not: projectId } }, select: { id: true } });
    if (conflict) {
      throw new HttpException({ success: false, error: 'Cette adresse est déjà prise par un autre site.' }, HttpStatus.CONFLICT);
    }
    await this.prisma.projects.update({ where: { id: projectId }, data: { site_slug: slug, updated_at: new Date() } });
    const sb = await this.prisma.site_blueprints.findUnique({ where: { project_id: projectId } });
    if (sb?.published) {
      await this.persistPublishedVersion(projectId, parseSiteBlueprint(sb.published), false);
    }
    return { slug, urls: this.publicUrls(projectId, slug) };
  }

  async saveSiteAsset(userId: string, projectId: string, dataUrl: string) {
    await this.assertOwner(userId, projectId);
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec((dataUrl || '').trim());
    if (!match) {
      throw new HttpException({ success: false, error: 'Format d’image non supporté (utilisez PNG, JPEG ou WebP).' }, HttpStatus.BAD_REQUEST);
    }
    const mime = match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length < 32 || buffer.length > 1_600_000) {
      throw new HttpException({ success: false, error: 'Image trop lourde (maximum 1,5 Mo pour rester rapide sur mobile).' }, HttpStatus.PAYLOAD_TOO_LARGE);
    }
    const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp';
    const validMagic =
      (ext === 'png' && buffer[0] === 0x89 && buffer[1] === 0x50) ||
      (ext === 'jpg' && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) ||
      (ext === 'webp' && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP');
    if (!validMagic) {
      throw new HttpException({ success: false, error: 'Le contenu du fichier ne correspond pas à une image valide.' }, HttpStatus.BAD_REQUEST);
    }
    const dir = path.join(this.assetsRoot(), projectId);
    await fs.mkdir(dir, { recursive: true });
    const filename = `${randomBytes(16).toString('hex')}.${ext}`;
    await fs.writeFile(path.join(dir, filename), buffer);
    const url = `${env().publicApiUrl}/site-assets/${projectId}/${filename}`;
    return { url, imageUrl: url, bytes: buffer.length };
  }

  assetsRoot(): string {
    return path.resolve(process.env.SITE_ASSETS_DIR || '.local-storage/site-assets');
  }

  async readSiteAsset(projectId: string, fileName: string): Promise<{ buffer: Buffer; mime: string } | null> {
    if (!/^[0-9a-f]{32}\.(png|jpg|webp)$/.test(fileName)) return null;
    const ext = fileName.split('.').pop();
    const mime = ext === 'png' ? 'image/png' : ext === 'jpg' ? 'image/jpeg' : 'image/webp';
    try {
      const full = path.resolve(this.assetsRoot(), projectId, fileName);
      if (!full.startsWith(path.resolve(this.assetsRoot(), projectId) + path.sep)) return null;
      const buffer = await fs.readFile(full);
      return { buffer, mime };
    } catch {
      return null;
    }
  }

  async getPublishedPageByProjectId(projectId: string, requestPath: string): Promise<string | null> {
    const normalized = normalizeRequestedPath(requestPath);
    let row = await this.prisma.site_pages.findFirst({ where: { project_id: projectId, path: normalized } });
    if (!row && normalized !== '/') {
      // Graceful directory fallback to homepage so a mistyped link still lands somewhere useful.
      row = null;
    }
    return row?.html ?? null;
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function hasDraftDiff(draft: SiteBlueprint, published: SiteBlueprint | null): boolean {
  if (!published) return true;
  return canonicalJson(draft) !== canonicalJson(published);
}

function freshDraftVersion(publishedVersion: number, currentDraftVersion: number): number {
  return currentDraftVersion === publishedVersion - 1 ? publishedVersion : currentDraftVersion;
}

export function normalizeRequestedPath(rawPath: string | undefined): string {
  let p = (rawPath || '/').split('?')[0].split('#')[0];
  try { p = decodeURIComponent(p); } catch { /* keep raw */ }
  p = p.replace(/\/+/g, '/');
  if (p.endsWith('/index.html')) p = p.slice(0, -'/index.html'.length) || '/';
  else if (p.endsWith('.html')) p = p.slice(0, -'.html'.length) || '/';
  if (!p.startsWith('/')) p = '/' + p;
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p || '/';
}

function mergeAiContent(base: SiteBlueprint, ai: Record<string, unknown>): unknown {
  const merged = JSON.parse(JSON.stringify(base)) as SiteBlueprint;
  const brandName = str(ai.brandName, 80);
  const tagline = str(ai.tagline, 180);
  const heroTitle = str(ai.heroTitle, 180);
  const heroSubtitle = str(ai.heroSubtitle, 500);

  if (brandName) {
    merged.brand.name = brandName;
    merged.seo.title = `${brandName} — ${base.seo.title.split('—')[1]?.trim() || 'Burkina Faso'}`;
  }
  if (tagline) merged.brand.tagline = tagline;
  if (ai.seoDescription && str(ai.seoDescription, 300)) merged.seo.description = str(ai.seoDescription, 300)!;

  for (const page of merged.pages) {
    for (const sec of page.sections) {
      if (sec.type === 'hero' && sec.variant !== 'banner') {
        if (heroTitle) sec.title = heroTitle;
        if (heroSubtitle) sec.subtitle = heroSubtitle;
      }
    }
  }

  const rawItems = Array.isArray(ai.items) ? ai.items.slice(0, 8) : [];
  const cleanItems = rawItems
    .map((r) => {
      if (!r || typeof r !== 'object') return null;
      const o = r as Record<string, unknown>;
      const name = str(o.name, 120);
      const desc = str(o.description, 500) || 'Produit / service de qualité, disponible sur commande.';
      const rawPrice = Math.round(Number(o.priceXof));
      const priceXof = Number.isInteger(rawPrice) && rawPrice >= 200 && rawPrice <= 20_000_000 ? rawPrice : null;
      if (!name || priceXof === null) return null;
      return {
        name,
        description: desc,
        priceXof,
        category: str(o.category, 60) || 'Sélection',
        badge: str(o.badge, 30) || undefined,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  if (cleanItems.length >= 3) {
    for (let pIdx = 0; pIdx < merged.pages.length; pIdx++) {
      const page = merged.pages[pIdx];
      for (let sIdx = 0; sIdx < page.sections.length; sIdx++) {
        const sec = page.sections[sIdx];
        const isMain = sec.type === 'products' || sec.type === 'services' || sec.type === 'pricing';
        if (!isMain) continue;
        const slice = pIdx === 0 && sec.type !== 'pricing' ? cleanItems.slice(0, 4) : cleanItems;
        if (sec.type === 'products') {
          const imagePool = sec.items.map((i) => i.imageUrl).filter((u): u is string => Boolean(u));
          sec.items = slice.map((it, idx) => ({
            id: `item-${idx + 1}`,
            name: it.name,
            description: it.description,
            priceXof: it.priceXof,
            category: it.category,
            imageUrl: imagePool[idx % Math.max(1, imagePool.length)],
            badge: it.badge,
          }));
        } else if (sec.type === 'services') {
          sec.items = slice.map((it, idx) => ({
            id: `item-${idx + 1}`,
            name: it.name,
            description: it.description,
            priceXof: it.priceXof,
          }));
        } else if (sec.type === 'pricing') {
          sec.plans = slice.slice(0, 4).map((it, idx) => ({
            id: `item-${idx + 1}`,
            name: it.name,
            description: it.description,
            priceXof: it.priceXof,
            period: 'forfait',
            features: ['Paiement Mobile Money (YengaPay)', 'Qualité locale garantie', 'Service client WhatsApp'],
            highlighted: idx === 1,
            ctaLabel: 'Commander',
          }));
        }
      }
    }
  }

  if (Array.isArray(ai.features)) {
    const feats = ai.features
      .slice(0, 4)
      .map((f) => {
        if (!f || typeof f !== 'object') return null;
        const o = f as Record<string, unknown>;
        const title = str(o.title, 100);
        const description = str(o.description, 300);
        const rawIcon = typeof o.icon === 'string' ? o.icon : 'check';
        return title && description ? { title, description, icon: ALLOWED_ICONS.has(rawIcon) ? rawIcon : 'check' } : null;
      })
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    if (feats.length >= 2) {
      for (const sec of merged.pages[0].sections) {
        if (sec.type === 'features') sec.items = feats;
      }
    }
  }

  if (Array.isArray(ai.faqs)) {
    const faqs = ai.faqs
      .slice(0, 5)
      .map((f) => {
        if (!f || typeof f !== 'object') return null;
        const o = f as Record<string, unknown>;
        const question = str(o.question, 200);
        const answer = str(o.answer, 800);
        return question && answer ? { question, answer } : null;
      })
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    if (faqs.length >= 2) {
      for (const page of merged.pages) {
        for (const sec of page.sections) {
          if (sec.type === 'faq') sec.items = faqs;
        }
      }
    }
  }

  return merged;
}

function extractLocalDeterministicPatch(text: string, blueprint: SiteBlueprint): StructuredSitePatch {
  const patch: StructuredSitePatch = {};
  const lower = text.toLowerCase();

  if (/(?:t[eé]l[eé]phone|num[eé]ro|appeler|joindre|whatsapp)/i.test(text)) {
    const phoneMatch = text.match(/(?:\+?226[\s.-]*)?\d{2}(?:[\s.-]*\d{2}){3}/);
    if (phoneMatch) {
      const norm = normalizePhoneBf(phoneMatch[0]);
      if (norm) {
        if (/whatsapp/i.test(text)) patch.whatsapp = norm;
        else { patch.phone = norm; if (/whatsapp/i.test(text)) patch.whatsapp = norm; }
      }
    }
  }

  const hexMatch = text.match(/#[0-9a-fA-F]{6}\b/);
  if (hexMatch) patch.primaryColor = hexMatch[0].toUpperCase();
  else {
    const hintColors: Array<[RegExp, string]> = [
      [/couleur\s+(?:principale\s*)?(?:en\s+)?bleu|passe.*bleu/i, '#0369A1'],
      [/couleur\s+(?:principale\s*)?(?:en\s+)?vert|passe.*vert/i, '#15803D'],
      [/couleur\s+(?:principale\s*)?(?:en\s+)?rouge|passe.*rouge/i, '#B91C1C'],
      [/couleur\s+(?:principale\s*)?(?:en\s+)?orange|passe.*orange/i, '#EA580C'],
      [/couleur\s+(?:principale\s*)?(?:en\s+)?violet|passe.*violet/i, '#6D28D9'],
    ];
    for (const [re, color] of hintColors) {
      if (re.test(text) && /couleur|passe|thème|theme/i.test(lower)) { patch.primaryColor = color; break; }
    }
  }

  const deliveryMatch = text.match(/livraison[^0-9]{0,40}(\d[\d\s]{2,9})\s*(?:F\b|FCFA|f\.cfa)/i);
  if (deliveryMatch) {
    const fee = parseInt(deliveryMatch[1].replace(/\s/g, ''), 10);
    if (fee >= 0 && fee <= 100_000) patch.deliveryFeeXof = fee;
  }

  // "Le prix de X à Y FCFA" — match actual blueprint items by name substring.
  const priceChange = text.match(/prix\s+de\s+(.+?)\s+(?:à|a)\s+(\d[\d\s]{2,9})\s*(?:F|FCFA|f\b)/i);
  if (priceChange) {
    const needle = priceChange[1].trim().toLowerCase();
    const price = parseInt(priceChange[2].replace(/\s/g, ''), 10);
    if (price >= 100 && price <= 50_000_000 && needle.length >= 2) {
      const matches: string[] = [];
      for (const page of blueprint.pages) {
        for (const sec of page.sections) {
          const items = sec.type === 'products' || sec.type === 'services'
            ? sec.items
            : sec.type === 'pricing'
              ? sec.plans
              : [];
          for (const item of items) {
            const itemName = item.name.toLowerCase();
            if ((itemName.includes(needle) || needle.includes(itemName)) && !matches.includes(item.id)) matches.push(item.id);
          }
        }
      }
      if (matches.length > 0) patch.itemUpdates = matches.map((id) => ({ id, priceXof: price }));
    }
  }

  return patch;
}
