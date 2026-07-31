#!/usr/bin/env node
/**
 * One-shot migration: encrypt legacy plaintext `user_provider_keys.api_key`
 * values in place with AES-256-GCM, prefixing ciphertext with `enc:v1:`.
 *
 * Uses the same PostgREST access path and key derivation as the running app
 * (see src/modules/profile/provider-keys.service.ts and
 * src/lib/encryption.service.ts), so rows it writes are readable by the app.
 *
 * Idempotent: rows already starting with `enc:v1:` are skipped. Safe to re-run.
 * Logs counts only — never key material.
 *
 * Env required: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TOKEN_ENCRYPTION_KEY
 * (falls back to a key derived from ADMIN_JWT_SECRET, matching the app's dev
 * fallback). A backend/.env file is picked up automatically if present.
 *
 * Usage: node scripts/encrypt-provider-keys.mjs
 */

import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENC_PREFIX = 'enc:v1:';

// Pick up backend/.env without requiring dotenv (process env wins).
try {
  const envPath = join(dirname(fileURLToPath(import.meta.url)), '..', '.env');
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m || m[1].startsWith('#')) continue;
    if (process.env[m[1]] === undefined || process.env[m[1]] === '') {
      process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
} catch {
  // No .env file; rely on the process environment.
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_URL and/or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

// Mirrors EncryptionService key derivation: 32-byte base64, hex, or
// arbitrary string hashed to 32 bytes; dev fallback derives from
// ADMIN_JWT_SECRET.
function deriveKey() {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (raw) {
    let buf = Buffer.from(raw, 'base64');
    if (buf.length !== 32) buf = Buffer.from(raw, 'hex');
    if (buf.length !== 32) buf = createHash('sha256').update(raw).digest();
    return buf;
  }
  const adminSecret = process.env.ADMIN_JWT_SECRET;
  if (!adminSecret) {
    console.error('TOKEN_ENCRYPTION_KEY is not set and no ADMIN_JWT_SECRET fallback is available');
    process.exit(1);
  }
  console.warn('TOKEN_ENCRYPTION_KEY not set; deriving key from ADMIN_JWT_SECRET (app dev fallback)');
  return createHash('sha256').update(adminSecret).digest();
}

function encrypt(key, plainText) {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  return ENC_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

const baseUrl = `${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/user_provider_keys`;
const headers = {
  apikey: SERVICE_ROLE_KEY,
  Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  'Content-Type': 'application/json',
};

async function main() {
  const key = deriveKey();

  const res = await fetch(`${baseUrl}?select=user_id,provider,api_key`, { headers });
  if (!res.ok) {
    throw new Error(`Failed to read user_provider_keys: ${res.status} ${await res.text()}`);
  }
  const rows = await res.json();

  const legacy = rows.filter(
    (r) => typeof r.api_key === 'string' && r.api_key.length > 0 && !r.api_key.startsWith(ENC_PREFIX),
  );

  let encrypted = 0;
  let failed = 0;
  for (const row of legacy) {
    const query = `user_id=eq.${encodeURIComponent(row.user_id)}&provider=eq.${encodeURIComponent(row.provider)}`;
    const patch = await fetch(`${baseUrl}?${query}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        api_key: encrypt(key, row.api_key),
        updated_at: new Date().toISOString(),
      }),
    });
    if (patch.ok) {
      encrypted += 1;
    } else {
      failed += 1;
      console.error(`Failed to encrypt key for provider ${row.provider}: ${patch.status} ${await patch.text()}`);
    }
  }

  console.log(
    `Done. scanned=${rows.length} alreadyEncrypted=${rows.length - legacy.length} encrypted=${encrypted} failed=${failed}`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
