import { backendApiUrl } from './backendConfig';

async function studioFetch<T = unknown>(
  path: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<{ ok: true; data: T; status: number } | { ok: false; error: string; status: number; data?: unknown }> {
  const { timeoutMs = 30_000, ...rest } = init ?? {};
  try {
    const res = await fetch(backendApiUrl(`/api${path}`), {
      credentials: 'include',
      ...rest,
      signal: rest.signal ?? AbortSignal.timeout(timeoutMs),
      headers: {
        ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
        ...(rest.headers || {}),
      },
    });
    const text = await res.text();
    let parsed: unknown = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { error: text.slice(0, 200) }; }
    if (!res.ok) {
      const obj = parsed as { error?: unknown; message?: unknown };
      const error =
        typeof obj.error === 'string' ? obj.error :
        typeof obj.message === 'string' ? obj.message :
        `Erreur serveur (HTTP ${res.status})`;
      return { ok: false, error, status: res.status, data: parsed };
    }
    return { ok: true, data: parsed as T, status: res.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error && err.name !== 'TimeoutError' && err.name !== 'AbortError'
        ? `Connexion au serveur impossible : ${err.message}`
        : 'Le serveur met trop de temps à répondre. Réessayez dans un instant.',
      status: 0,
    };
  }
}

export interface BfMethodOption {
  id: string;
  label: string;
  shortLabel: string;
  color: string;
  textColor: string;
}

export interface SectorInfo {
  id: string;
  label: string;
  shortLabel: string;
  emoji: string;
  description: string;
  examplePrompt: string;
}

export interface PaletteColors {
  primary: string;
  secondary: string;
  accent: string;
  bg: string;
  surface: string;
  text: string;
  muted: string;
}

export interface PaletteOption {
  id: string;
  palette: PaletteColors;
}

export interface DeliveryZone {
  label: string;
  feeXof: number;
}

export interface CatalogProductItem {
  id: string;
  name: string;
  description?: string;
  priceXof: number;
  oldPriceXof?: number;
  category?: string;
  imageUrl?: string;
  badge?: string;
}

export interface CatalogServiceItem {
  id: string;
  name: string;
  description: string;
  priceXof?: number;
  unit?: string;
  duration?: string;
  imageUrl?: string;
}

export interface PricingPlanItem {
  id: string;
  name: string;
  priceXof: number;
  period?: string;
  description?: string;
  features: string[];
  highlighted: boolean;
  ctaLabel?: string;
}

export type StudioSection =
  | { type: 'hero'; variant: 'split' | 'centered' | 'banner'; badge?: string; title: string; subtitle: string; imageUrl?: string; id?: string; primaryCta?: { label: string; href: string }; secondaryCta?: { label: string; href: string }; highlights: string[] }
  | { type: 'products'; id?: string; title: string; subtitle?: string; items: CatalogProductItem[]; enableCart: boolean }
  | { type: 'services'; id?: string; title: string; subtitle?: string; items: CatalogServiceItem[] }
  | { type: 'pricing'; id?: string; title: string; subtitle?: string; plans: PricingPlanItem[] }
  | { type: 'features'; title: string; subtitle?: string; items: Array<{ title: string; description: string; icon?: string }> }
  | { type: 'faq'; title: string; items: Array<{ question: string; answer: string }> }
  | { type: 'booking'; id?: string; title: string; subtitle?: string; services: string[]; slots: string[]; buttonLabel: string }
  | { type: 'trust' | 'stats' | 'gallery' | 'testimonials' | 'cta' | 'contact'; title?: string; subtitle?: string; id?: string };

export interface StudioPage {
  slug: string;
  title: string;
  navLabel: string;
  sections: StudioSection[];
}

export interface SiteBlueprint {
  schemaVersion: 1;
  sector: string;
  locale: 'fr' | 'en';
  country: 'BF';
  currency: 'XOF';
  style: { preset: string; radius: string };
  brand: { name: string; tagline: string; logoUrl?: string; fontStyle: string; palette: PaletteColors };
  contact: {
    phone: string; whatsapp: string; email?: string; city: string; address: string;
    quartier?: string; hours?: string; facebook?: string; instagram?: string; tiktok?: string;
  };
  seo: { title: string; description: string; keywords: string[] };
  pages: StudioPage[];
  payment: {
    provider: 'yengapay';
    currency: 'XOF';
    methods: string[];
    allowCod: boolean;
    allowWhatsapp: boolean;
    pickupEnabled: boolean;
    deliveryEnabled: boolean;
    deliveryZones: DeliveryZone[];
  };
}

export interface SiteDomainRow {
  id: string;
  hostname: string;
  status: string;
  dns_verified: boolean;
  ssl_status: string;
  is_primary: boolean;
  verification_token: string;
  dns_records?: unknown;
  last_checked_at?: string | null;
  verified_at?: string | null;
}

export interface StudioState {
  project: { id: string; name: string; site_slug: string | null; custom_domain: string | null };
  draft: SiteBlueprint;
  published: SiteBlueprint | null;
  draftVersion: number;
  publishedVersion: number;
  publishedAt: string | null;
  hasUnpublishedChanges: boolean;
  history: Array<{ version?: number; publishedAt?: string | null }>;
  urls: { pathUrl: string; slugUrl: string; subdomainUrl: string | null };
  paymentConfigured: boolean;
  paymentEnvironment: string | null;
  domains: SiteDomainRow[];
  sectors: SectorInfo[];
  palettes: PaletteOption[];
}

export interface IntegrationConfig {
  configured: boolean;
  environment: 'sandbox' | 'production';
  yengapayGroupId: string;
  yengapayProjectId: string;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  hasWebhookSecret: boolean;
  enabledMethods: string[];
  allowCod: boolean;
  allowWhatsapp: boolean;
  whatsappNumber: string;
  deliveryZones: DeliveryZone[];
  lastVerifiedAt: string | null;
  lastVerifyMessage: string | null;
  lastIsSandbox: boolean | null;
  canUseLive: boolean;
  availableMethods: BfMethodOption[];
  webhookUrl: string;
  returnUrl: string;
  consoleUrl: string;
  setupSteps: string[];
}

export interface SiteOrderRow {
  id: string;
  reference: string;
  customer_name: string;
  customer_phone: string;
  customer_phone_display?: string;
  customer_email?: string | null;
  delivery_mode: string;
  delivery_zone: string | null;
  delivery_address: string | null;
  items: Array<{ id?: string; title?: string; quantity?: number; priceXof?: number }> | null;
  notes: string | null;
  subtotal_xof: number;
  delivery_fee_xof: number;
  amount_xof: number;
  payment_method: string;
  payment_status: string;
  fulfillment_status: string;
  is_sandbox: boolean | null;
  receipt_number: string | null;
  manual_payment_reference: string | null;
  paid_at: string | null;
  created_at: string;
}

export interface SiteSubmissionRow {
  id: string;
  reference: string;
  type: string;
  name: string;
  phone: string;
  email: string | null;
  service: string | null;
  preferred_date: string | null;
  preferred_time: string | null;
  message: string | null;
  status: string;
  created_at: string;
}

export interface StudioSiteSummary {
  id: string;
  name: string;
  slug: string | null;
  customDomain: string | null;
  status: string;
  url: string;
  publishedVersion: number;
  publishedAt: string | null;
  updatedAt: string;
}

export function getSiteCatalog() {
  return studioFetch<{ sectors: SectorInfo[]; palettes: PaletteOption[] }>('/site-builder/catalog');
}

export function getPaymentStatus(reference: string) {
  return studioFetch<{
    reference: string;
    status: string;
    plan: string | null;
    amount: number;
    currency: string;
    isSandbox: boolean | null;
    paidAt: string | null;
    currentPlan: string;
    subscribed: boolean;
  }>(`/payments/${encodeURIComponent(reference)}/status`, { timeoutMs: 35_000 });
}

export function getMyStudioSites() {
  return studioFetch<{ sites: StudioSiteSummary[] }>('/site-builder/sites');
}

export interface StudioStreamCallbacks {
  onStage?: (label: string, stage: string) => void;
  onReady?: (data: { projectId: string; slug: string; urls: StudioState['urls']; blueprint: SiteBlueprint; publishedVersion: number; sector: string }) => void;
  onDone?: (data: { projectId: string; slug: string; blueprint: SiteBlueprint; publishedVersion: number; aiEnriched: boolean; message: string }) => void;
  onError?: (message: string, status?: number) => void;
}

export async function startStudioGenerationStream(
  prompt: string,
  sector: string | undefined,
  callbacks: StudioStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const res = await fetch(backendApiUrl('/api/site-builder/generate/stream'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ prompt, sector }),
      signal,
    });
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '');
      let msg = `Erreur serveur (HTTP ${res.status})`;
      try {
        const j = JSON.parse(text) as { error?: string; message?: string };
        msg = j.error || j.message || msg;
      } catch { if (text) msg = text.slice(0, 200); }
      callbacks.onError?.(msg, res.status);
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let sawTerminal = false;
    const handleBlock = (block: string) => {
      let event = 'message';
      let dataStr = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) return;
      try {
        const data = JSON.parse(dataStr) as Record<string, unknown>;
        if (event === 'stage') callbacks.onStage?.(String(data.label || ''), String(data.stage || ''));
        else if (event === 'ready') { sawTerminal = false; callbacks.onReady?.(data as never); }
        else if (event === 'done') { sawTerminal = true; callbacks.onDone?.(data as never); }
        else if (event === 'error') { sawTerminal = true; callbacks.onError?.(String(data.error || 'Erreur de génération'), Number(data.status || 500)); }
      } catch {
        // ignore malformed frame
      }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        handleBlock(block);
      }
    }
    if (buffer.trim()) handleBlock(buffer);
    if (!sawTerminal) {
      // Stream closed after done is normal; only error when neither done nor error arrived.
    }
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') return;
    callbacks.onError?.(err instanceof Error ? err.message : 'Connexion interrompue pendant la génération');
  }
}

export function getStudioState(projectId: string) {
  return studioFetch<StudioState>(`/projects/${projectId}/site`);
}

export function getDraftPreview(projectId: string, path = '/') {
  return studioFetch<{ html: string; path: string; pages: string[] }>(
    `/projects/${projectId}/site/preview?path=${encodeURIComponent(path)}`,
    { timeoutMs: 45_000 },
  );
}

export function sendStudioChat(projectId: string, message: string, publish?: boolean) {
  return studioFetch<{
    reply: string;
    blueprint: SiteBlueprint;
    draftVersion: number;
    publishedVersion: number;
    hasUnpublishedChanges: boolean;
    aiUsed: boolean;
    publishedNow: boolean;
  }>(`/projects/${projectId}/site/chat`, {
    method: 'POST',
    body: JSON.stringify({ message, publish }),
    timeoutMs: 95_000,
  });
}

export function patchStudioContent(projectId: string, patch: Record<string, unknown>) {
  return studioFetch<{
    blueprint: SiteBlueprint;
    summaryFr: string;
    draftVersion: number;
    publishedVersion: number;
    hasUnpublishedChanges: boolean;
  }>(`/projects/${projectId}/site/content`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
    timeoutMs: 30_000,
  });
}

export function publishStudioSite(projectId: string) {
  return studioFetch<{ ok: boolean; publishedVersion: number; urls: StudioState['urls']; message: string }>(
    `/projects/${projectId}/site/publish`,
    { method: 'POST', body: '{}', timeoutMs: 30_000 },
  );
}

export function rollbackStudioSite(projectId: string, version: number) {
  return studioFetch<{ ok: boolean; publishedVersion: number; blueprint: SiteBlueprint; message: string }>(
    `/projects/${projectId}/site/rollback`,
    { method: 'POST', body: JSON.stringify({ version }), timeoutMs: 30_000 },
  );
}

export function updateStudioSlug(projectId: string, slug: string) {
  return studioFetch<{ slug: string; urls: StudioState['urls'] }>(`/projects/${projectId}/site/slug`, {
    method: 'POST',
    body: JSON.stringify({ slug }),
  });
}

export function uploadSiteAsset(projectId: string, dataUrl: string) {
  return studioFetch<{ url: string; imageUrl: string; bytes: number }>(`/projects/${projectId}/site/assets`, {
    method: 'POST',
    body: JSON.stringify({ dataUrl }),
    timeoutMs: 45_000,
  });
}

export function getPaymentIntegration(projectId: string) {
  return studioFetch<IntegrationConfig>(`/projects/${projectId}/payments/integration`);
}

export function savePaymentIntegration(projectId: string, body: Record<string, unknown>) {
  return studioFetch<IntegrationConfig>(`/projects/${projectId}/payments/integration`, {
    method: 'PUT',
    body: JSON.stringify(body),
    timeoutMs: 30_000,
  });
}

export function verifyPaymentIntegration(projectId: string) {
  return studioFetch<{
    ok: boolean;
    message?: string;
    error?: string;
    isSandbox?: boolean;
    warnings: string[];
    sampleCheckoutUrl?: string;
    integration?: IntegrationConfig;
  }>(`/projects/${projectId}/payments/integration/verify`, { method: 'POST', body: '{}', timeoutMs: 65_000 });
}

export function getMerchantOrders(projectId: string) {
  return studioFetch<{
    currency: string;
    orders: SiteOrderRow[];
    stats: { paidCount: number; paidRevenueXof: number; todayRevenueXof: number };
  }>(`/projects/${projectId}/orders`, { timeoutMs: 30_000 });
}

export function updateMerchantOrder(
  projectId: string,
  orderId: string,
  body: { fulfillmentStatus?: string; markPaid?: boolean; manualPaymentReference?: string },
) {
  return studioFetch<SiteOrderRow>(`/projects/${projectId}/orders/${orderId}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function simulateSandboxOrder(projectId: string, orderId: string) {
  return studioFetch<{ matched: boolean; status: string }>(`/projects/${projectId}/orders/${orderId}/simulate-sandbox`, {
    method: 'POST',
    body: '{}',
  });
}

export function getMerchantSubmissions(projectId: string) {
  return studioFetch<SiteSubmissionRow[]>(`/projects/${projectId}/submissions`, { timeoutMs: 30_000 });
}

export function updateMerchantSubmission(projectId: string, submissionId: string, status: string) {
  return studioFetch<SiteSubmissionRow>(`/projects/${projectId}/submissions/${submissionId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function checkDomainAvailability(domain: string) {
  return studioFetch<{
    domain: string;
    available: boolean | null;
    note: string;
    isBf: boolean;
    registrars: Array<{ name: string; url: string; note: string }>;
  }>(`/site-builder/domain-availability?domain=${encodeURIComponent(domain)}`, { timeoutMs: 20_000 });
}

export function getProjectDomains(projectId: string) {
  return studioFetch<{ domains: SiteDomainRow[] }>(`/projects/${projectId}/domains`);
}

export function addProjectDomain(projectId: string, domain: string, includeWww = true) {
  return studioFetch<{
    ok: boolean;
    primaryDomain: SiteDomainRow;
    domains: SiteDomainRow[];
    instructions: { stepsFr: string[]; sslNote: string };
  }>(`/projects/${projectId}/domains`, {
    method: 'POST',
    body: JSON.stringify({ domain, includeWww }),
    timeoutMs: 30_000,
  });
}

export function verifyProjectDomain(projectId: string, domainId: string) {
  return studioFetch<{
    ok: boolean;
    verified: boolean;
    domain: SiteDomainRow;
    checks: Array<{ type: string; name: string; fqdn: string; expected: string; found: string[]; ok: boolean; purpose: string }>;
    message: string;
    siteUrl?: string;
  }>(`/projects/${projectId}/domains/${domainId}/verify`, { method: 'POST', body: '{}', timeoutMs: 45_000 });
}

export function setPrimaryProjectDomain(projectId: string, domainId: string) {
  return studioFetch<{ ok: boolean; hostname: string }>(`/projects/${projectId}/domains/${domainId}/primary`, {
    method: 'POST',
    body: '{}',
  });
}

export function removeProjectDomain(projectId: string, domainId: string) {
  return studioFetch<{ ok: boolean }>(`/projects/${projectId}/domains/${domainId}`, { method: 'DELETE' });
}
