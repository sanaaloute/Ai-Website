import { z } from 'zod';
import { DEFAULT_BF_METHOD_IDS, DEFAULT_DELIVERY_ZONES, sanitizeDeliveryZones, sanitizeMethodIds } from '@/lib/yengapay-core';

const hexColor = (fallback: string) =>
  z.string().regex(/^#[0-9a-fA-F]{6}$/).default(fallback);

const ctaLinkSchema = z.object({
  label: z.string().min(1).max(80),
  href: z.string().max(300).default('#catalogue'),
});

export const sectionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hero'),
    id: z.string().max(60).optional(),
    variant: z.enum(['split', 'centered', 'banner']).default('split'),
    badge: z.string().max(80).optional(),
    title: z.string().min(1).max(180),
    subtitle: z.string().min(1).max(500),
    primaryCta: ctaLinkSchema.optional(),
    secondaryCta: ctaLinkSchema.optional(),
    imageUrl: z.string().max(600).optional(),
    highlights: z.array(z.string().max(60)).max(6).default([]),
  }),
  z.object({
    type: z.literal('trust'),
    title: z.string().max(120).optional(),
    items: z.array(z.string().max(80)).min(1).max(10).default(['Paiement Mobile Money', 'Livraison rapide', 'Commande WhatsApp']),
  }),
  z.object({
    type: z.literal('products'),
    id: z.string().max(60).optional(),
    title: z.string().min(1).max(120),
    subtitle: z.string().max(300).optional(),
    items: z.array(
      z.object({
        id: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/),
        name: z.string().min(1).max(120),
        description: z.string().max(500).optional(),
        priceXof: z.number().int().min(0).max(100_000_000),
        oldPriceXof: z.number().int().min(0).max(100_000_000).optional(),
        category: z.string().max(60).optional(),
        imageUrl: z.string().max(600).optional(),
        badge: z.string().max(40).optional(),
        unit: z.string().max(30).optional(),
      }),
    ).min(1).max(60),
    enableCart: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('services'),
    id: z.string().max(60).optional(),
    title: z.string().min(1).max(120),
    subtitle: z.string().max(300).optional(),
    items: z.array(
      z.object({
        id: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/),
        name: z.string().min(1).max(120),
        description: z.string().max(500).default(''),
        priceXof: z.number().int().min(0).max(100_000_000).optional(),
        unit: z.string().max(30).optional(),
        duration: z.string().max(40).optional(),
        imageUrl: z.string().max(600).optional(),
      }),
    ).min(1).max(40),
  }),
  z.object({
    type: z.literal('pricing'),
    id: z.string().max(60).optional(),
    title: z.string().min(1).max(120),
    subtitle: z.string().max(300).optional(),
    plans: z.array(
      z.object({
        id: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/),
        name: z.string().min(1).max(80),
        priceXof: z.number().int().min(0).max(100_000_000),
        period: z.string().max(30).optional(),
        description: z.string().max(300).optional(),
        features: z.array(z.string().max(120)).max(12).default([]),
        highlighted: z.boolean().default(false),
        ctaLabel: z.string().max(50).optional(),
      }),
    ).min(1).max(6),
  }),
  z.object({
    type: z.literal('features'),
    title: z.string().min(1).max(120),
    subtitle: z.string().max(300).optional(),
    items: z.array(
      z.object({
        title: z.string().min(1).max(100),
        description: z.string().min(1).max(300),
        icon: z.string().max(30).optional(),
      }),
    ).min(1).max(8),
  }),
  z.object({
    type: z.literal('stats'),
    items: z.array(z.object({ value: z.string().max(30), label: z.string().max(80) })).min(2).max(6),
  }),
  z.object({
    type: z.literal('testimonials'),
    title: z.string().min(1).max(120),
    subtitle: z.string().max(300).optional(),
    items: z.array(
      z.object({
        name: z.string().min(1).max(80),
        city: z.string().max(60).optional(),
        quote: z.string().min(1).max(400),
        rating: z.number().int().min(1).max(5).default(5),
      }),
    ).min(1).max(9),
  }),
  z.object({
    type: z.literal('gallery'),
    title: z.string().min(1).max(120),
    subtitle: z.string().max(300).optional(),
    images: z.array(z.object({ url: z.string().min(1).max(600), caption: z.string().max(100).optional() })).min(1).max(16),
  }),
  z.object({
    type: z.literal('faq'),
    title: z.string().min(1).max(120),
    items: z.array(z.object({ question: z.string().min(1).max(200), answer: z.string().min(1).max(800) })).min(1).max(15),
  }),
  z.object({
    type: z.literal('booking'),
    id: z.string().max(60).optional(),
    title: z.string().min(1).max(120),
    subtitle: z.string().max(300).optional(),
    services: z.array(z.string().max(100)).min(1).max(20).default(['Consultation / rendez-vous']),
    slots: z.array(z.string().max(30)).max(12).default(['08:30', '10:00', '11:30', '14:00', '15:30', '17:00']),
    buttonLabel: z.string().max(60).default('Réserver mon créneau'),
  }),
  z.object({
    type: z.literal('contact'),
    id: z.string().max(60).optional(),
    title: z.string().min(1).max(120).default('Contact & localisation'),
    subtitle: z.string().max(300).optional(),
    showForm: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('cta'),
    title: z.string().min(1).max(160),
    subtitle: z.string().max(300).optional(),
    ctaLabel: z.string().max(60).default('Commander sur WhatsApp'),
    ctaHref: z.string().max(300).default('whatsapp'),
  }),
]);

export const pageSchema = z.object({
  slug: z.string().max(80),
  title: z.string().min(1).max(120),
  navLabel: z.string().min(1).max(40),
  sections: z.array(sectionSchema).min(1).max(20),
});

export const siteBlueprintSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  sector: z.string().min(1).max(50).default('generique'),
  locale: z.enum(['fr', 'en']).default('fr'),
  country: z.literal('BF').default('BF'),
  currency: z.literal('XOF').default('XOF'),
  style: z.object({
    preset: z.enum(['modern', 'elegant', 'bold', 'warm', 'clean']).default('modern'),
    radius: z.enum(['sharp', 'soft', 'round']).default('soft'),
  }).default({ preset: 'modern', radius: 'soft' }),
  brand: z.object({
    name: z.string().min(1).max(80),
    tagline: z.string().max(180).default(''),
    logoUrl: z.string().max(600).optional(),
    fontStyle: z.enum(['sans', 'serif', 'modern']).default('modern'),
    palette: z.object({
      primary: hexColor('#0F766E'),
      secondary: hexColor('#115E59'),
      accent: hexColor('#F59E0B'),
      bg: hexColor('#FAFAF7'),
      surface: hexColor('#FFFFFF'),
      text: hexColor('#102A2A'),
      muted: hexColor('#5B6B6B'),
    }).default({
      primary: '#0F766E',
      secondary: '#115E59',
      accent: '#F59E0B',
      bg: '#FAFAF7',
      surface: '#FFFFFF',
      text: '#102A2A',
      muted: '#5B6B6B',
    }),
  }),
  contact: z.object({
    phone: z.string().max(30).default('+226 70 00 00 00'),
    whatsapp: z.string().max(30).default('+22670000000'),
    email: z.string().max(160).optional(),
    city: z.string().max(80).default('Ouagadougou'),
    address: z.string().max(200).default('Ouagadougou, Burkina Faso'),
    quartier: z.string().max(100).optional(),
    hours: z.string().max(200).optional(),
    facebook: z.string().max(300).optional(),
    instagram: z.string().max(300).optional(),
    tiktok: z.string().max(300).optional(),
  }).default({
    phone: '+226 70 00 00 00',
    whatsapp: '+22670000000',
    city: 'Ouagadougou',
    address: 'Ouagadougou, Burkina Faso',
  }),
  seo: z.object({
    title: z.string().min(1).max(160),
    description: z.string().min(1).max(300),
    keywords: z.array(z.string().max(60)).max(20).default([]),
  }),
  pages: z.array(pageSchema).min(1).max(8),
  payment: z.object({
    provider: z.literal('yengapay').default('yengapay'),
    currency: z.literal('XOF').default('XOF'),
    methods: z.array(z.string()).default([...DEFAULT_BF_METHOD_IDS]),
    allowCod: z.boolean().default(true),
    allowWhatsapp: z.boolean().default(true),
    pickupEnabled: z.boolean().default(true),
    deliveryEnabled: z.boolean().default(true),
    deliveryZones: z.array(z.object({ label: z.string(), feeXof: z.number().int().min(0) })).default([...DEFAULT_DELIVERY_ZONES]),
  }).default({
    provider: 'yengapay',
    currency: 'XOF',
    methods: [...DEFAULT_BF_METHOD_IDS],
    allowCod: true,
    allowWhatsapp: true,
    pickupEnabled: true,
    deliveryEnabled: true,
    deliveryZones: DEFAULT_DELIVERY_ZONES,
  }),
});

export type SiteBlueprint = z.infer<typeof siteBlueprintSchema>;
export type SitePage = z.infer<typeof pageSchema>;
export type SiteSection = z.infer<typeof sectionSchema>;

export function normalizePagePath(rawSlug: string | undefined, isFirst: boolean): string {
  if (isFirst) return '/';
  const slug = (rawSlug ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug ? `/${slug}` : `/${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeSiteSlug(raw: string, fallbackSeed?: string): string {
  const base = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const slug = base.length >= 3 ? base : `site-${(fallbackSeed ?? Math.random().toString(36).slice(2, 8)).slice(0, 8)}`;
  return slug;
}

export function parseSiteBlueprint(value: unknown): SiteBlueprint {
  const parsed = siteBlueprintSchema.parse(value);
  parsed.payment.methods = sanitizeMethodIds(parsed.payment.methods);
  parsed.payment.deliveryZones = sanitizeDeliveryZones(parsed.payment.deliveryZones, DEFAULT_DELIVERY_ZONES);
  return parsed;
}

/** Recursively merge plain objects; arrays and primitives in `patch` replace base. */
export function mergeBlueprintValue(base: unknown, patch: unknown): unknown {
  if (patch === undefined) return base;
  if (Array.isArray(patch) || Array.isArray(base) || patch === null || typeof patch !== 'object') return patch;
  const b = (base && typeof base === 'object' ? base : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...b };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    out[k] = mergeBlueprintValue(b[k], v);
  }
  return out;
}

export interface CatalogItem {
  id: string;
  title: string;
  priceXof: number;
  kind: 'product' | 'service' | 'package';
  description?: string;
}

/** Authoritative server-side price catalog for checkout (client never sends prices). */
export function extractPurchasableCatalog(bp: SiteBlueprint): Map<string, CatalogItem> {
  const map = new Map<string, CatalogItem>();
  for (const page of bp.pages) {
    for (const section of page.sections) {
      if (section.type === 'products') {
        for (const item of section.items) {
          if (item.priceXof > 0) {
            map.set(item.id, {
              id: item.id,
              title: item.name,
              priceXof: item.priceXof,
              kind: 'product',
              description: item.description,
            });
          }
        }
      } else if (section.type === 'services') {
        for (const item of section.items) {
          if ((item.priceXof ?? 0) > 0) {
            map.set(item.id, {
              id: item.id,
              title: item.name,
              priceXof: item.priceXof as number,
              kind: 'service',
              description: item.description,
            });
          }
        }
      } else if (section.type === 'pricing') {
        for (const plan of section.plans) {
          if (plan.priceXof > 0) {
            map.set(plan.id, {
              id: plan.id,
              title: plan.name,
              priceXof: plan.priceXof,
              kind: 'package',
              description: plan.description,
            });
          }
        }
      }
    }
  }
  return map;
}
