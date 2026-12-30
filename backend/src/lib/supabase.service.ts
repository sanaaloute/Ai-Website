import { Injectable, Logger } from '@nestjs/common';
import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import * as jwt from 'jsonwebtoken';
import { env, getLocalAuthJwtSecret, getLocalPostgrestUrl, isLocalPostgresEnabled } from '@/config/env';
import { PrismaService } from './prisma.service';

const SUPABASE_FETCH_TIMEOUT_MS = 10_000;

const timedFetch: typeof fetch = (input, init) => {
  const timeoutSignal = AbortSignal.timeout(SUPABASE_FETCH_TIMEOUT_MS);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : timeoutSignal;
  return fetch(input, { ...init, signal });
};

function userFromClaims(payload: jwt.JwtPayload): User {
  return {
    id: String(payload.sub),
    aud: typeof payload.aud === 'string' ? payload.aud : 'authenticated',
    role: typeof payload.role === 'string' ? payload.role : 'authenticated',
    email: typeof payload.email === 'string' ? payload.email : '',
    phone: typeof payload.phone === 'string' ? payload.phone : '',
    app_metadata: (payload.app_metadata as Record<string, unknown>) ?? { provider: 'email', providers: ['email'] },
    user_metadata: (payload.user_metadata as Record<string, unknown>) ?? {},
    identities: [],
    is_anonymous: false,
    created_at: new Date().toISOString(),
  } as unknown as User;
}

@Injectable()
export class SupabaseService {
  private readonly logger = new Logger(SupabaseService.name);
  public readonly admin: SupabaseClient;
  public readonly anon: SupabaseClient;

  constructor(private readonly prisma: PrismaService) {
    const e = env();
    this.admin = isLocalPostgresEnabled()
      ? this.createLocalRestClient('service_role')
      : createClient(e.supabaseUrl, e.supabaseServiceRoleKey, {
          auth: { autoRefreshToken: false, persistSession: false },
          global: { fetch: timedFetch },
        });
    this.anon = this.createAnonClient();
  }

  private localRoleToken(role: 'service_role' | 'anon'): string {
    return jwt.sign({ role, aud: 'authenticated', iss: 'ai-website-local' }, getLocalAuthJwtSecret(), {
      algorithm: 'HS256',
      expiresIn: '12h',
    });
  }

  /**
   * Local PostgREST serves tables at the root path (`/users`), whereas
   * supabase-js requests `<SUPABASE_URL>/rest/v1/users` (normally stripped by
   * Supabase's Kong gateway). Rewrite that prefix here so every existing
   * `.from(...)` query hits local PostgREST unchanged.
   */
  private createLocalRestClient(role: 'service_role' | 'anon'): SupabaseClient {
    const localFetch: typeof fetch = (input, init) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const marker = '/rest/v1/';
      const idx = raw.indexOf(marker);
      const target = idx >= 0 ? `${getLocalPostgrestUrl()}/${raw.slice(idx + marker.length)}` : raw;
      return timedFetch(target, init);
    };

    return createClient('http://local-postgrest.internal', this.localRoleToken(role), {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: localFetch },
    });
  }

  createAnonClient(): SupabaseClient {
    if (isLocalPostgresEnabled()) return this.createLocalRestClient('anon');
    const e = env();
    return createClient(e.supabaseUrl, e.supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: timedFetch },
    });
  }

  async verifyAccessToken(token: string): Promise<User | null> {
    if (!token) return null;
    if (isLocalPostgresEnabled()) {
      try {
        const payload = jwt.verify(token, getLocalAuthJwtSecret(), {
          algorithms: ['HS256'],
          issuer: 'ai-website-local',
          audience: 'authenticated',
        });
        if (typeof payload === 'string' || !payload.sub) return null;
        return userFromClaims(payload);
      } catch {
        return null;
      }
    }
    try {
      const { data, error } = await this.admin.auth.getUser(token);
      return error || !data.user ? null : data.user;
    } catch {
      return null;
    }
  }

  async deleteAuthUser(id: string): Promise<{ error: Error | null }> {
    if (isLocalPostgresEnabled()) {
      try {
        await this.prisma.$executeRaw`DELETE FROM auth.users WHERE id = ${id}::uuid`;
        return { error: null };
      } catch (err) {
        return { error: err instanceof Error ? err : new Error(String(err)) };
      }
    }
    const { error } = await this.admin.auth.admin.deleteUser(id);
    return { error: error ?? null };
  }

  async getUser(id: string): Promise<{ data: User | null; error: Error | null }> {
    if (isLocalPostgresEnabled()) {
      try {
        const row = await this.prisma.users.findUnique({ where: { id } });
        if (!row) return { data: null, error: null };
        return {
          data: {
            id: row.id,
            aud: 'authenticated',
            role: 'authenticated',
            email: row.email,
            phone: row.phone ?? '',
            app_metadata: { provider: 'email', providers: ['email'] },
            user_metadata: { full_name: row.full_name, avatar_url: row.avatar_url },
            identities: [],
            is_anonymous: false,
            created_at: row.created_at.toISOString(),
            updated_at: row.updated_at.toISOString(),
          } as unknown as User,
          error: null,
        };
      } catch (err) {
        return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
      }
    }
    try {
      const { data, error } = await this.admin.auth.admin.getUserById(id);
      return { data: data.user, error };
    } catch (err) {
      this.logger.error(`Failed to fetch user ${id}`, err instanceof Error ? err.stack : undefined);
      return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
    }
  }

  async getProfile(userId: string): Promise<Record<string, unknown> | null> {
    const { data, error } = await this.admin.from('users').select('*').eq('id', userId).single();
    if (error) {
      this.logger.warn(`getProfile error: ${error.message}`);
      return null;
    }
    return data;
  }

  async updateProfile(userId: string, patch: Record<string, unknown>): Promise<boolean> {
    const { error } = await this.admin.from('users').update(patch).eq('id', userId);
    if (error) {
      this.logger.error(`updateProfile error: ${error.message}`);
      return false;
    }
    return true;
  }

}
