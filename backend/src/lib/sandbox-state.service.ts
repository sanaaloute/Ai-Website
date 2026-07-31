import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from './redis.service';

export interface SandboxInfo {
  createdAt: string;
  endAt: string;
  renewing?: boolean;
  /** Epoch ms when the renewing flag was set; used to detect stale flags
   * left behind by a crashed renewal so the scheduler can retry. */
  renewingSince?: number;
  /** Owner of the sandbox (authenticated creator); used for usage metering. */
  userId?: string;
  /** SHA-256 hash of the last installed package.json, used to skip redundant npm installs. */
  packageJsonHash?: string;
}

export interface PocketbaseInfo {
  url: string;
  adminEmail: string;
  adminPassword: string;
}

/**
 * TTL for `sandbox:owner:{sandboxId}` ownership entries. Sandboxes live 1
 * hour and every renewal creates a fresh sandbox (and entry), so 2 hours is
 * ample headroom while still letting orphaned keys expire on their own.
 */
const SANDBOX_OWNER_TTL_SECONDS = 2 * 60 * 60;

/**
 * Stores all sandbox metadata in Redis so the backend can be horizontally
 * scaled. Live E2B `Sandbox` objects remain in a local LRU cache inside
 * E2BService because they are not serializable, but all lifecycle, chain,
 * and PocketBase metadata is persisted here.
 */
@Injectable()
export class SandboxStateService {
  private readonly logger = new Logger(SandboxStateService.name);

  constructor(private readonly redis: RedisService) {}

  private get redisClient() {
    return this.redis.getClient();
  }

  private key(...parts: string[]) {
    return `sandbox:${parts.join(':')}`;
  }

  private async setJson(key: string, value: unknown, ttlSeconds = 86400): Promise<void> {
    await this.redisClient.setex(key, ttlSeconds, JSON.stringify(value));
  }

  private async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.redisClient.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch (e) {
      this.logger.warn(`Failed to parse Redis key ${key}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  async setSandboxInfo(sandboxId: string, info: SandboxInfo): Promise<void> {
    await this.setJson(this.key(sandboxId, 'info'), info, 86400);
    if (info.userId) {
      await this.addUserSandbox(info.userId, sandboxId);
    }
  }

  // ── Liveness tracking (session-tied renewal) ────────────────────────────

  /**
   * Stamp a sandbox as actively used. Called from E2BService.attach(), which
   * both the frontend's 30s status poll and the agent's ensureAlive flow
   * through — one point covers all liveness signals.
   */
  async touchSandbox(sandboxId: string): Promise<void> {
    await this.redisClient.setex(this.key(sandboxId, 'lastSeen'), 86400, String(Date.now()));
  }

  /** Epoch ms of the last liveness stamp, or null when never stamped. */
  async getSandboxLastSeen(sandboxId: string): Promise<number | null> {
    const raw = await this.redisClient.get(this.key(sandboxId, 'lastSeen'));
    return raw ? parseInt(raw, 10) : null;
  }

  // ── Per-user sandbox index (one live sandbox per session) ───────────────

  async addUserSandbox(userId: string, sandboxId: string): Promise<void> {
    await this.redisClient.sadd(this.key('user', userId, 'sandboxes'), sandboxId);
    await this.redisClient.expire(this.key('user', userId, 'sandboxes'), 86400);
  }

  async listUserSandboxes(userId: string): Promise<string[]> {
    return this.redisClient.smembers(this.key('user', userId, 'sandboxes'));
  }

  async removeUserSandbox(userId: string, sandboxId: string): Promise<void> {
    await this.redisClient.srem(this.key('user', userId, 'sandboxes'), sandboxId);
  }

  // ── Ownership registry (sandbox access control) ─────────────────────────

  /**
   * Record the owner of a sandbox (`sandbox:owner:{sandboxId}`) and index it
   * in the per-user set. Written on creation and refreshed on attach/renew.
   */
  async setSandboxOwner(sandboxId: string, userId: string): Promise<void> {
    await this.redisClient.setex(this.key('owner', sandboxId), SANDBOX_OWNER_TTL_SECONDS, userId);
    await this.addUserSandbox(userId, sandboxId);
  }

  async getSandboxOwner(sandboxId: string): Promise<string | null> {
    return this.redisClient.get(this.key('owner', sandboxId));
  }

  async deleteSandboxOwner(sandboxId: string): Promise<void> {
    const owner = await this.getSandboxOwner(sandboxId);
    if (owner) {
      await this.removeUserSandbox(owner, sandboxId);
    }
    await this.redisClient.del(this.key('owner', sandboxId));
  }

  async getSandboxInfo(sandboxId: string): Promise<SandboxInfo | null> {
    return this.getJson<SandboxInfo>(this.key(sandboxId, 'info'));
  }

  async deleteSandboxInfo(sandboxId: string): Promise<void> {
    await this.redisClient.del(this.key(sandboxId, 'info'));
  }

  async setChain(oldId: string, newId: string): Promise<void> {
    await this.redisClient.setex(this.key(oldId, 'chain'), 86400, newId);
  }

  async getChain(sandboxId: string): Promise<string | null> {
    return this.redisClient.get(this.key(sandboxId, 'chain'));
  }

  /**
   * Follows the chain of renewed sandbox IDs to the currently active one.
   */
  async getCurrentSandboxId(sandboxId: string): Promise<string> {
    let current = sandboxId;
    const seen = new Set<string>();
    while (true) {
      if (seen.has(current)) break;
      seen.add(current);
      const next = await this.getChain(current);
      if (!next) break;
      current = next;
    }
    return current;
  }

  async setPocketbaseInfo(sandboxId: string, info: PocketbaseInfo): Promise<void> {
    await this.setJson(this.key(sandboxId, 'pocketbase'), info, 86400);
  }

  async getPocketbaseInfo(sandboxId: string): Promise<PocketbaseInfo | null> {
    return this.getJson<PocketbaseInfo>(this.key(sandboxId, 'pocketbase'));
  }

  async deletePocketbaseInfo(sandboxId: string): Promise<void> {
    await this.redisClient.del(this.key(sandboxId, 'pocketbase'));
  }

  async listSandboxInfos(): Promise<Array<{ sandboxId: string; info: SandboxInfo }>> {
    const keys: string[] = [];
    let cursor = '0';
    do {
      const result = await this.redisClient.scan(cursor, 'MATCH', this.key('*', 'info'), 'COUNT', 100);
      cursor = result[0];
      keys.push(...result[1]);
    } while (cursor !== '0');

    const entries: Array<{ sandboxId: string; info: SandboxInfo }> = [];
    if (keys.length === 0) return entries;

    const values = await this.redisClient.mget(...keys);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const value = values[i];
      if (!value) continue;
      try {
        const sandboxId = key.replace(this.key(''), '').replace(':info', '');
        entries.push({ sandboxId, info: JSON.parse(value) as SandboxInfo });
      } catch (e) {
        this.logger.warn(`Failed to parse sandbox info from ${key}`);
      }
    }
    return entries;
  }

  /**
   * Acquires a short-lived Redis lock so only one pod/process renews a
   * sandbox at a time. Returns true if the lock was acquired.
   */
  async acquireRenewalLock(sandboxId: string, ttlSeconds = 300): Promise<boolean> {
    const result = await this.redisClient.set(this.key(sandboxId, 'renewal_lock'), '1', 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  async releaseRenewalLock(sandboxId: string): Promise<void> {
    await this.redisClient.del(this.key(sandboxId, 'renewal_lock'));
  }

  async clearSandboxState(sandboxId: string): Promise<void> {
    // Remove the sandbox from its owner's index before wiping its keys.
    const info = await this.getSandboxInfo(sandboxId);
    if (info?.userId) {
      await this.removeUserSandbox(info.userId, sandboxId);
    }
    const keys = await this.redisClient.keys(this.key(sandboxId, '*'));
    if (keys.length > 0) {
      await this.redisClient.del(...keys);
    }
  }

  async setPackageJsonHash(sandboxId: string, hash: string): Promise<void> {
    const info = await this.getSandboxInfo(sandboxId);
    if (info) {
      await this.setSandboxInfo(sandboxId, { ...info, packageJsonHash: hash });
    }
  }

  async getPackageJsonHash(sandboxId: string): Promise<string | undefined> {
    const info = await this.getSandboxInfo(sandboxId);
    return info?.packageJsonHash;
  }

  async clearPackageJsonHash(sandboxId: string): Promise<void> {
    const info = await this.getSandboxInfo(sandboxId);
    if (info) {
      const { packageJsonHash: _, ...rest } = info;
      await this.setSandboxInfo(sandboxId, rest);
    }
  }
}
