import { createHmac, timingSafeEqual } from 'node:crypto';

export type YengaPayEnvironment = 'sandbox' | 'production';

export interface YengaPayCredentials {
  apiKey: string;
  groupId: string;
  projectId: string;
  webhookSecret?: string;
  environment: YengaPayEnvironment;
  /** Override base host (default https://api.yengapay.com — never the unreachable staging subdomain). */
  baseUrl?: string;
}

export interface YengaPayArticle {
  title: string;
  description?: string;
  price: number;
  pictures?: string[];
}

export type NormalizedPaymentStatus = 'paid' | 'pending' | 'failed' | 'cancelled' | '';

export interface CreateIntentInput {
  amountXof: number;
  reference: string;
  articles?: YengaPayArticle[];
  customerNumber?: string;
  paymentSource?: string;
}

export interface CreateIntentResult {
  checkoutUrl: string;
  intentId: string;
  reference: string;
  status: NormalizedPaymentStatus | 'pending';
  isSandbox: boolean;
  paymentSources: unknown[];
  paymentFees: number | null;
  paymentGrossAmount: number | null;
}

export interface GetIntentResult {
  intentId: string;
  reference: string;
  checkoutUrl: string | null;
  status: NormalizedPaymentStatus;
  rawStatus: string;
  isSandbox: boolean | null;
  grossAmount: number | null;
  netAmount: number | null;
  currency: string | null;
  paymentSource: string | null;
  paymentIntentIsUsed: boolean | null;
}

export interface WebhookPaymentEvent {
  kind: 'payment' | 'payout' | 'other';
  eventName: string;
  reference: string;
  status: NormalizedPaymentStatus;
  rawStatus: string;
  transId: string;
  paymentIntentId: string;
  grossAmount: number | null;
  netAmount: number | null;
  fees: number | null;
  currency: string | null;
  paymentSource: string | null;
  operatorTransactionId: string | null;
  projectId: string;
  customerNumber: string | null;
  isSandbox: boolean | null;
  data: Record<string, unknown>;
}

export class YengaPayApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly providerCode?: string,
  ) {
    super(message);
    this.name = 'YengaPayApiError';
  }
}

export const DEFAULT_YENGAPAY_BASE_URL = 'https://api.yengapay.com';

export function normalizeYengaPayEnvironment(value: string | undefined | null): YengaPayEnvironment {
  const v = (value ?? '').trim().toLowerCase();
  return v === 'production' || v === 'prod' || v === 'live' ? 'production' : 'sandbox';
}

export function yengapayApiEnv(env: YengaPayEnvironment): 'test' | 'prod' {
  return env === 'production' ? 'prod' : 'test';
}

function apiBase(creds: YengaPayCredentials): string {
  const raw = (creds.baseUrl || process.env.YENGAPAY_BASE_URL || DEFAULT_YENGAPAY_BASE_URL).replace(/\/+$/, '');
  return raw.endsWith('/api/v1') ? raw : `${raw}/api/v1`;
}

function toNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export function extractIntentId(data: Record<string, unknown>): string {
  for (const key of ['id', 'paymentIntentId', 'payment_intent_id', 'intentId']) {
    const v = data[key];
    if (typeof v === 'string' && v) return v;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  const nested = data.paymentIntent;
  if (nested && typeof nested === 'object' && typeof (nested as { id?: unknown }).id === 'string') {
    return (nested as { id: string }).id;
  }
  return '';
}

export function extractRawStatus(data: Record<string, unknown>): string {
  for (const key of ['paymentStatus', 'transactionStatus', 'status']) {
    const v = data[key];
    if (typeof v === 'string' && v.trim()) return v.trim().toUpperCase();
  }
  return '';
}

export function normalizeYengaPayStatus(raw: string): NormalizedPaymentStatus {
  switch (raw.trim().toUpperCase()) {
    case 'DONE':
    case 'SUCCESS':
    case 'SUCCEEDED':
    case 'COMPLETED':
    case 'PAID':
      return 'paid';
    case 'FAILED':
    case 'FAILURE':
    case 'ERROR':
    case 'DECLINED':
      return 'failed';
    case 'CANCELLED':
    case 'CANCELED':
      return 'cancelled';
    case 'PENDING':
    case 'PROCESSING':
    case 'INITIATED':
    case 'CREATED':
    case 'QUEUED':
      return 'pending';
    default:
      return '';
  }
}

function safeProviderMessage(payload: unknown, fallback: string): { message: string; code?: string } {
  if (payload && typeof payload === 'object') {
    const p = payload as Record<string, unknown>;
    const msg = typeof p.message === 'string' ? p.message : typeof p.error === 'string' ? p.error : null;
    const code = typeof p.code === 'string' ? p.code : undefined;
    if (msg) return { message: msg.replace(/[\r\n]+/g, ' ').slice(0, 240), code };
  }
  return { message: fallback };
}

function isLocalBase(urlString: string): boolean {
  try {
    const u = new URL(urlString);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

async function fetchOnce(url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; ok: boolean; bodyText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const bodyText = await res.text();
    return { status: res.status, ok: res.ok, bodyText };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Bounded retry on transient socket/network drops and 5xx only — never on 4xx
 * (bad key or validation error fails immediately). POST retries reuse the exact
 * same reference and only re-fetch an unpaid checkout URL; callers still verify
 * final payment via HMAC webhook or server status GET.
 */
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxAttempts = 3,
): Promise<{ status: number; ok: boolean; bodyText: string }> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchOnce(url, init, timeoutMs);
      if ([502, 503, 504].includes(res.status) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      const isTimeout = (err as { name?: string })?.name === 'AbortError';
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 700 * attempt));
        continue;
      }
      if (isTimeout) {
        throw new YengaPayApiError('YengaPay ne répond pas à temps (délai dépassé après plusieurs tentatives).', 504, 'TIMEOUT');
      }
      const causeCode = (err as { cause?: { code?: string } })?.cause?.code;
      throw new YengaPayApiError(
        `Impossible de joindre YengaPay${causeCode ? ` (${causeCode})` : ''} après ${maxAttempts} tentatives. Vérifiez votre connexion internet.`,
        502,
        'NETWORK_ERROR',
      );
    }
  }
  throw lastErr instanceof Error ? lastErr : new YengaPayApiError('Erreur réseau YengaPay.', 502, 'NETWORK_ERROR');
}

export async function createPaymentIntent(
  creds: YengaPayCredentials,
  input: CreateIntentInput,
  timeoutMs = 25_000,
): Promise<CreateIntentResult> {
  if (!creds.apiKey || !creds.groupId || !creds.projectId) {
    throw new YengaPayApiError('Identifiants YengaPay incomplets (clé API, ID groupe, ID projet requis).', 400, 'MISSING_CREDENTIALS');
  }
  if (!Number.isInteger(input.amountXof) || input.amountXof < 1) {
    throw new YengaPayApiError('Le montant du paiement doit être un entier positif en FCFA (XOF).', 400, 'INVALID_AMOUNT');
  }
  if (!input.reference || input.reference.length < 3 || input.reference.length > 120) {
    throw new YengaPayApiError('Référence de paiement invalide.', 400, 'INVALID_REFERENCE');
  }

  const payload: Record<string, unknown> = {
    paymentAmount: input.amountXof,
    reference: input.reference,
    apiEnv: yengapayApiEnv(creds.environment),
  };
  if (input.articles && input.articles.length > 0) payload.articles = input.articles;
  if (input.customerNumber) payload.customerNumber = input.customerNumber;
  if (input.paymentSource) payload.paymentSource = input.paymentSource;

  const url = `${apiBase(creds)}/groups/${encodeURIComponent(creds.groupId)}/payment-intent/${encodeURIComponent(creds.projectId)}`;
  const res = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers: { 'x-api-key': creds.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    },
    timeoutMs,
  );

  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(res.bodyText) as Record<string, unknown>;
  } catch {
    if (!res.ok) {
      const safe = safeProviderMessage(null, `YengaPay HTTP ${res.status}`);
      throw new YengaPayApiError(safe.message, res.status);
    }
    throw new YengaPayApiError('Réponse YengaPay illisible (JSON invalide).', 502, 'INVALID_JSON');
  }

  if (res.status !== 200 && res.status !== 201) {
    const safe = safeProviderMessage(data, `Création du paiement refusée par YengaPay (HTTP ${res.status}).`);
    throw new YengaPayApiError(safe.message, res.status === 401 || res.status === 403 ? res.status : 502, safe.code);
  }

  const checkoutUrl = typeof data.checkoutPageUrlWithPaymentToken === 'string' ? data.checkoutPageUrlWithPaymentToken : '';
  if (!checkoutUrl || (!checkoutUrl.startsWith('https://') && !(isLocalBase(checkoutUrl)))) {
    throw new YengaPayApiError("YengaPay n'a pas renvoyé d'URL de paiement valide.", 502, 'MISSING_CHECKOUT_URL');
  }

  const rawStatus = extractRawStatus(data);
  const net = toNumberOrNull(data.paymentAmount);
  const gross = toNumberOrNull(data.paymentGrossAmount);
  return {
    checkoutUrl,
    intentId: extractIntentId(data),
    reference: typeof data.reference === 'string' && data.reference ? data.reference : input.reference,
    status: normalizeYengaPayStatus(rawStatus) || 'pending',
    // Authoritative sandbox flag from provider (apiEnv field in responses is not reliable).
    isSandbox: typeof data.isSandbox === 'boolean' ? data.isSandbox : creds.environment !== 'production',
    paymentSources: Array.isArray(data.paymentSources) ? data.paymentSources : [],
    paymentFees: toNumberOrNull(data.paymentFees),
    paymentGrossAmount: gross ?? net,
  };
}

export async function getPaymentIntent(
  creds: YengaPayCredentials,
  idOrReference: string,
  timeoutMs = 15_000,
): Promise<GetIntentResult | null> {
  if (!creds.apiKey || !creds.groupId || !creds.projectId || !idOrReference) return null;
  const url = `${apiBase(creds)}/groups/${encodeURIComponent(creds.groupId)}/payment-intent/project/${encodeURIComponent(creds.projectId)}/intent/${encodeURIComponent(idOrReference)}`;
  const res = await fetchWithRetry(
    url,
    { method: 'GET', headers: { 'x-api-key': creds.apiKey, Accept: 'application/json' } },
    timeoutMs,
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(res.bodyText);
    } catch {
      parsed = null;
    }
    const safe = safeProviderMessage(parsed, `Lecture du paiement YengaPay impossible (HTTP ${res.status}).`);
    throw new YengaPayApiError(safe.message, res.status >= 500 ? 502 : res.status, safe.code);
  }
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(res.bodyText) as Record<string, unknown>;
  } catch {
    return null;
  }
  const rawStatus = extractRawStatus(data);
  const net = toNumberOrNull(data.paymentAmount);
  const grossField = toNumberOrNull(data.paymentGrossAmount);
  const fees = toNumberOrNull(data.paymentFees);
  return {
    intentId: extractIntentId(data) || idOrReference,
    reference: typeof data.reference === 'string' ? data.reference : idOrReference,
    checkoutUrl: typeof data.checkoutPageUrlWithPaymentToken === 'string' ? data.checkoutPageUrlWithPaymentToken : null,
    status: normalizeYengaPayStatus(rawStatus) || 'pending',
    rawStatus,
    isSandbox: typeof data.isSandbox === 'boolean' ? data.isSandbox : null,
    grossAmount: grossField ?? (fees !== null && net !== null ? net + fees : net),
    netAmount: net,
    currency: typeof data.currency === 'string' ? data.currency : null,
    paymentSource: typeof data.paymentSource === 'string' ? data.paymentSource : null,
    paymentIntentIsUsed: typeof data.paymentIntentIsUsed === 'boolean' ? data.paymentIntentIsUsed : null,
  };
}

/**
 * HMAC-SHA256 hex of the exact raw request body, compared in constant time with
 * the X-Webhook-Hash header (docs.yengapay.com/guides/handling-webhooks).
 */
export function computeYengaPayWebhookHash(secret: string, rawBody: Buffer): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function verifyYengaPayWebhookHash(secret: string, rawBody: Buffer, headerHash: string | undefined): boolean {
  if (!secret || !rawBody || rawBody.length === 0 || !headerHash) return false;
  const expected = computeYengaPayWebhookHash(secret, rawBody);
  const received = headerHash.trim().toLowerCase();
  if (received.length !== expected.length || !/^[0-9a-f]+$/.test(received)) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function parseYengaPayWebhook(eventNameHeader: string | undefined, rawBody: Buffer): WebhookPaymentEvent {
  let data: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody.toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not object');
    }
    data = parsed as Record<string, unknown>;
  } catch {
    throw new YengaPayApiError('Corps de webhook JSON invalide.', 400, 'INVALID_JSON');
  }

  const eventName = (eventNameHeader ?? '').trim().toLowerCase();
  const kind: WebhookPaymentEvent['kind'] = eventName.startsWith('payout.')
    ? 'payout'
    : eventName && !eventName.startsWith('payment.')
      ? 'other'
      : 'payment';

  const rawStatus = extractRawStatus(data);
  const netAmount = toNumberOrNull(data.paymentAmount ?? data.netAmount);
  const fees = toNumberOrNull(data.paymentFees ?? data.fees);
  const explicitGross = toNumberOrNull(data.paymentGrossAmount ?? data.totalAmount);
  const grossAmount = explicitGross ?? (netAmount !== null && fees !== null ? netAmount + fees : netAmount);
  const statusFromBody = normalizeYengaPayStatus(rawStatus);
  const status: NormalizedPaymentStatus = statusFromBody || (eventName === 'payment.success' ? 'paid' : '');

  const refValue = data.reference ?? data.externalId;
  const reference = typeof refValue === 'string' ? refValue : refValue != null ? String(refValue) : '';

  const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const transId = strOrNull(data.transId) ?? strOrNull(data.id) ?? '';
  const intentId = strOrNull(data.paymentIntentId) ?? '';

  return {
    kind,
    eventName,
    reference,
    status,
    rawStatus,
    transId,
    paymentIntentId: intentId,
    grossAmount,
    netAmount,
    fees,
    currency: strOrNull(data.currency),
    paymentSource: strOrNull(data.paymentSource),
    operatorTransactionId: strOrNull(data.paymentSourceTransactionID) ?? strOrNull(data.operatorTransId),
    projectId: data.projectId != null ? String(data.projectId) : '',
    customerNumber: strOrNull(data.customerNumber),
    isSandbox: typeof data.isSandbox === 'boolean' ? data.isSandbox : null,
    data,
  };
}

export interface BfPaymentMethodDef {
  id: string;
  label: string;
  shortLabel: string;
  color: string;
  textColor: string;
  yengapayHints: string[];
}

export const BF_PAYMENT_METHODS: BfPaymentMethodDef[] = [
  { id: 'orange_money', label: 'Orange Money', shortLabel: 'Orange', color: '#FF7900', textColor: '#FFFFFF', yengapayHints: ['orange'] },
  { id: 'moov_money', label: 'Moov Money', shortLabel: 'Moov', color: '#0066B3', textColor: '#FFFFFF', yengapayHints: ['moov'] },
  { id: 'wave', label: 'Wave', shortLabel: 'Wave', color: '#1DC8FF', textColor: '#082F49', yengapayHints: ['wave'] },
  { id: 'telecel_money', label: 'Telecel Money', shortLabel: 'Telecel', color: '#E30613', textColor: '#FFFFFF', yengapayHints: ['telecel'] },
  { id: 'coris_money', label: 'Coris Money', shortLabel: 'Coris', color: '#005EB8', textColor: '#FFFFFF', yengapayHints: ['coris'] },
  { id: 'sank_money', label: 'Sank Money', shortLabel: 'Sank', color: '#EAB308', textColor: '#1F2937', yengapayHints: ['sank'] },
  { id: 'ligdicash', label: 'LigdiCash', shortLabel: 'LigdiCash', color: '#16A34A', textColor: '#FFFFFF', yengapayHints: ['ligdicash', 'ligdi'] },
];

export const DEFAULT_BF_METHOD_IDS = [
  'orange_money',
  'moov_money',
  'wave',
  'telecel_money',
  'coris_money',
];

export function sanitizeMethodIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [...DEFAULT_BF_METHOD_IDS];
  const valid = new Set(BF_PAYMENT_METHODS.map((m) => m.id));
  const out = Array.from(new Set(input.filter((v): v is string => typeof v === 'string' && valid.has(v))));
  return out.length > 0 ? out : [...DEFAULT_BF_METHOD_IDS];
}

/** Normalize Burkinabè local numbers (8 digits) or +226/00226 prefixes to E.164 (+226XXXXXXXX). */
export function normalizePhoneBf(input: unknown): string | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const raw = String(input).trim();
  if (!raw) return null;
  const hadPlus = raw.startsWith('+');
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  let national: string | null = null;
  if (digits.startsWith('00226')) national = digits.slice(5);
  else if (digits.startsWith('226')) national = digits.slice(3);
  else if (!hadPlus && !digits.startsWith('00')) national = digits;

  if (national !== null) {
    if (!/^\d{8,9}$/.test(national) || /^0+$/.test(national)) return null;
    return `+226${national}`;
  }
  if (hadPlus && digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  return null;
}

export function formatPhoneBfDisplay(phone: string | null | undefined): string {
  if (!phone) return '';
  const norm = normalizePhoneBf(phone) ?? phone;
  if (norm.startsWith('+226')) {
    const local = norm.slice(4);
    return `+226 ${local.replace(/(\d{2})(?=\d)/g, '$1 ').trim()}`;
  }
  return norm;
}

export function maskPhoneBf(phone: string | null | undefined): string {
  if (!phone) return '';
  const norm = normalizePhoneBf(phone) ?? phone;
  if (norm.length < 2) return '••••';
  return `+226 •• •• •• ${norm.slice(-2)}`;
}

export function formatXof(amount: number): string {
  return `${Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
}

export interface DeliveryZone {
  label: string;
  feeXof: number;
}

export function sanitizeDeliveryZones(input: unknown, fallback: DeliveryZone[]): DeliveryZone[] {
  if (!Array.isArray(input)) return fallback;
  const clean: DeliveryZone[] = [];
  for (const item of input.slice(0, 40)) {
    if (!item || typeof item !== 'object') continue;
    const label = String((item as { label?: unknown }).label ?? '').trim().slice(0, 80);
    const feeRaw = Number((item as { feeXof?: unknown }).feeXof);
    if (label && Number.isFinite(feeRaw) && feeRaw >= 0 && feeRaw <= 1_000_000) {
      clean.push({ label, feeXof: Math.round(feeRaw) });
    }
  }
  return clean.length > 0 ? clean : fallback;
}

export const DEFAULT_DELIVERY_ZONES: DeliveryZone[] = [
  { label: 'Ouagadougou — Centre (commune 1)', feeXof: 1000 },
  { label: 'Ouagadougou — Autres communes / secteurs', feeXof: 1500 },
  { label: 'Bobo-Dioulasso / autres villes', feeXof: 2500 },
];
