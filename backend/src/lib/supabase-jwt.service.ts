import { Injectable, Logger } from '@nestjs/common';
import { User } from '@supabase/supabase-js';
import { createRemoteJWKSet, jwtVerify, JWTVerifyGetKey, JWTPayload } from 'jose';
import * as jwt from 'jsonwebtoken';
import { SupabaseService } from './supabase.service';
import { env, getLocalAuthJwtSecret, isLocalPostgresEnabled } from '@/config/env';

/** Small leeway for exp/nbf so minor clock drift doesn't reject valid sessions. */
const CLOCK_TOLERANCE_SECONDS = 30;

/** How long JWKS keys are cached in memory before re-fetching. */
const JWKS_CACHE_MAX_AGE_MS = 10 * 60 * 1000;

/** Claims present in a Supabase Auth access token (ES256/RS256 or legacy HS256). */
interface SupabaseJwtClaims extends JWTPayload {
  email?: string;
  phone?: string;
  role?: string;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
  is_anonymous?: boolean;
}

/**
 * Local verification of Supabase Auth access tokens, avoiding a network round
 * trip to Supabase on every authenticated request.
 *
 * Verification order:
 *  1. JWKS from {SUPABASE_URL}/auth/v1/.well-known/jwks.json (ES256/RS256,
 *     modern Supabase projects). Keys are cached in memory for 10 minutes.
 *  2. Legacy HS256 shared secret (SUPABASE_JWT_SECRET), for older projects.
 *  3. Network fallback: supabase.admin.auth.getUser(token), identical to the
 *     previous behavior, when both local options are unavailable or fail.
 */
@Injectable()
export class SupabaseJwtService {
  private readonly logger = new Logger(SupabaseJwtService.name);
  private jwks: JWTVerifyGetKey | null = null;

  constructor(private readonly supabase: SupabaseService) {}

  /**
   * Verifies an access token and returns a Supabase User object (same shape as
   * `admin.auth.getUser()`'s `data.user`), or null when the token is invalid.
   */
  async verifyAccessToken(token: string): Promise<User | null> {
    if (isLocalPostgresEnabled()) {
      return this.verifyLocalToken(token);
    }
    const claims = (await this.verifyWithJwks(token)) ?? this.verifyWithLegacySecret(token);
    if (claims?.sub) {
      return this.buildUserFromClaims(claims);
    }
    return this.verifyViaSupabase(token);
  }

  private verifyLocalToken(token: string): User | null {
    const secret = getLocalAuthJwtSecret();
    if (!secret || secret.length < 32) return null;
    try {
      const payload = jwt.verify(token, secret, {
        algorithms: ['HS256'],
        issuer: 'ai-website-local',
        audience: 'authenticated',
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      });
      if (typeof payload === 'string' || typeof payload.sub !== 'string') return null;
      return this.buildUserFromClaims(payload as SupabaseJwtClaims);
    } catch (err) {
      this.logger.debug(`Local JWT verification failed: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }

  private getJwks(): JWTVerifyGetKey {
    if (!this.jwks) {
      const url = new URL(`${env().supabaseUrl}/auth/v1/.well-known/jwks.json`);
      this.jwks = createRemoteJWKSet(url, { cacheMaxAge: JWKS_CACHE_MAX_AGE_MS });
    }
    return this.jwks;
  }

  private async verifyWithJwks(token: string): Promise<SupabaseJwtClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.getJwks(), {
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      });
      return payload as SupabaseJwtClaims;
    } catch (err) {
      this.logger.debug(`JWKS verification failed: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }

  private verifyWithLegacySecret(token: string): SupabaseJwtClaims | null {
    const secret = process.env.SUPABASE_JWT_SECRET;
    if (!secret) return null;
    try {
      const payload = jwt.verify(token, secret, {
        algorithms: ['HS256'],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      });
      return payload as SupabaseJwtClaims;
    } catch (err) {
      this.logger.debug(`HS256 verification failed: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }

  private async verifyViaSupabase(token: string): Promise<User | null> {
    const { data, error } = await this.supabase.admin.auth.getUser(token);
    if (error || !data.user) {
      return null;
    }
    return data.user;
  }

  /**
   * Reconstructs the Supabase User shape from JWT claims. Fields not carried by
   * the token (identities, timestamps) get neutral defaults; consumers only rely
   * on id/email/phone/role/app_metadata/user_metadata, which the JWT provides.
   */
  private buildUserFromClaims(claims: SupabaseJwtClaims): User {
    return {
      id: claims.sub as string,
      aud: typeof claims.aud === 'string' ? claims.aud : 'authenticated',
      role: claims.role,
      email: claims.email ?? '',
      phone: claims.phone ?? '',
      app_metadata: claims.app_metadata ?? {},
      user_metadata: claims.user_metadata ?? {},
      identities: [],
      is_anonymous: claims.is_anonymous ?? false,
    } as unknown as User;
  }
}
