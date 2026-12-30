import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { SupabaseService } from './supabase.service';
import { getLocalAuthJwtSecret, isLocalPostgresEnabled } from '@/config/env';

const BUCKET = 'project-files';

function chunk<T>(arr: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    result.push(arr.slice(i, i + size));
  }
  return result;
}

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private bucketEnsured = false;

  constructor(private readonly supabase: SupabaseService) {}

  async onModuleInit(): Promise<void> {
    if (isLocalPostgresEnabled()) {
      await fs.mkdir(this.localRoot(), { recursive: true });
      this.logger.log(`Using local filesystem storage at ${this.localRoot()}`);
      return;
    }
    await this.ensureBucket();
  }

  private localRoot(): string {
    return path.resolve(process.env.LOCAL_STORAGE_DIR || '.local-storage');
  }

  private safeLocalPath(key: string): string {
    const root = this.localRoot();
    const resolved = path.resolve(root, key);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new Error('Invalid storage key');
    }
    return resolved;
  }

  private localSign(payload: string): string {
    return createHmac('sha256', getLocalAuthJwtSecret()).update(payload).digest('base64url');
  }

  private localDownloadToken(userId: string, projectId: string, expiresIn: number): string {
    const body = Buffer.from(JSON.stringify({ userId, projectId, exp: Math.floor(Date.now() / 1000) + expiresIn })).toString('base64url');
    return `${body}.${this.localSign(body)}`;
  }

  private verifyLocalToken(token: string): { userId: string; projectId: string } | null {
    const [body, sig] = (token || '').split('.');
    if (!body || !sig) return null;
    const expected = this.localSign(body);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
        userId?: string;
        projectId?: string;
        exp?: number;
      };
      if (!parsed.userId || !parsed.projectId || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
      return { userId: parsed.userId, projectId: parsed.projectId };
    } catch {
      return null;
    }
  }

  private async localWrite(key: string, data: string | Buffer): Promise<string | null> {
    try {
      const filePath = this.safeLocalPath(key);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, data);
      return key;
    } catch (err) {
      this.logger.error(`Local storage write failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  private async localRead(key: string): Promise<Buffer | null> {
    try {
      return await fs.readFile(this.safeLocalPath(key));
    } catch {
      return null;
    }
  }

  private async localDeleteTree(prefix: string): Promise<void> {
    const target = this.safeLocalPath(prefix);
    await fs.rm(target, { recursive: true, force: true });
  }

  private path(userId: string, projectId: string, name: string): string {
    return `${userId}/projects/${projectId}/${name}`;
  }

  async ensureBucket(): Promise<void> {
    if (isLocalPostgresEnabled()) return;
    if (this.bucketEnsured) return;
    try {
      const { data: buckets, error: listError } = await this.supabase.admin.storage.listBuckets();
      if (listError) {
        this.logger.error(`ensureBucket listBuckets error: ${listError.message}`);
        return;
      }
      if (!buckets?.find((b) => b.name === BUCKET)) {
        const { error } = await this.supabase.admin.storage.createBucket(BUCKET, { public: false });
        if (error) {
          this.logger.error(`ensureBucket createBucket error: ${error.message}`);
          return;
        }
        this.logger.log(`Created storage bucket: ${BUCKET}`);
      } else {
        this.logger.log(`Storage bucket already exists: ${BUCKET}`);
      }
      this.bucketEnsured = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`ensureBucket unexpected error: ${msg}`);
    }
  }

  async uploadLatest(userId: string, projectId: string, payload: Record<string, unknown>): Promise<string | null> {
    const key = this.path(userId, projectId, 'latest.json');
    if (isLocalPostgresEnabled()) return this.localWrite(key, JSON.stringify(payload));
    await this.ensureBucket();
    const { error } = await this.supabase.admin.storage
      .from(BUCKET)
      .upload(key, JSON.stringify(payload), { contentType: 'application/json', upsert: true });
    if (error) {
      this.logger.error(`uploadLatest error: ${error.message}`);
      return null;
    }
    return key;
  }

  async downloadLatest(userId: string, projectId: string): Promise<Record<string, unknown> | null> {
    const key = this.path(userId, projectId, 'latest.json');
    if (isLocalPostgresEnabled()) {
      const buf = await this.localRead(key);
      if (!buf) return null;
      try {
        return JSON.parse(buf.toString('utf8'));
      } catch {
        return null;
      }
    }
    const { data, error } = await this.supabase.admin.storage.from(BUCKET).download(key);
    if (error || !data) return null;
    try {
      return JSON.parse(await data.text());
    } catch {
      return null;
    }
  }

  async uploadFile(userId: string, projectId: string, relativePath: string, content: string): Promise<string | null> {
    const key = `${this.path(userId, projectId, 'files')}/${relativePath}`;
    if (isLocalPostgresEnabled()) return this.localWrite(key, content);
    await this.ensureBucket();
    const { error } = await this.supabase.admin.storage
      .from(BUCKET)
      .upload(key, content, { contentType: 'text/plain', upsert: true });
    if (error) {
      this.logger.error(`uploadFile error: ${error.message}`);
      return null;
    }
    return key;
  }

  async downloadFile(userId: string, projectId: string, relativePath: string): Promise<string | null> {
    const key = `${this.path(userId, projectId, 'files')}/${relativePath}`;
    if (isLocalPostgresEnabled()) {
      const buf = await this.localRead(key);
      return buf ? buf.toString('utf8') : null;
    }
    const { data, error } = await this.supabase.admin.storage.from(BUCKET).download(key);
    if (error || !data) return null;
    return data.text();
  }

  async uploadZip(userId: string, projectId: string, zipBuffer: Buffer): Promise<string | null> {
    const key = this.path(userId, projectId, 'project.zip');
    if (isLocalPostgresEnabled()) return this.localWrite(key, zipBuffer);
    await this.ensureBucket();
    const { error } = await this.supabase.admin.storage
      .from(BUCKET)
      .upload(key, zipBuffer, { contentType: 'application/zip', upsert: true });
    if (error) {
      this.logger.error(`uploadZip error: ${error.message}`);
      return null;
    }
    return key;
  }

  async readLocalZipByToken(token: string): Promise<{ buffer: Buffer } | null> {
    if (!isLocalPostgresEnabled()) return null;
    const claims = this.verifyLocalToken(token);
    if (!claims) return null;
    const buf = await this.localRead(this.path(claims.userId, claims.projectId, 'project.zip'));
    return buf ? { buffer: buf } : null;
  }

  async getSignedZipUrl(userId: string, projectId: string, expiresIn = 600): Promise<string | null> {
    if (isLocalPostgresEnabled()) {
      return `/api/storage/local-zip?token=${encodeURIComponent(this.localDownloadToken(userId, projectId, expiresIn))}`;
    }
    const key = this.path(userId, projectId, 'project.zip');
    const { data, error } = await this.supabase.admin.storage.from(BUCKET).createSignedUrl(key, expiresIn);
    if (error) {
      this.logger.error(`getSignedZipUrl error: ${error.message}`);
      return null;
    }
    return data?.signedUrl ?? null;
  }

  async listFiles(userId: string, projectId: string): Promise<string[]> {
    const prefix = `${userId}/projects/${projectId}/files/`;
    if (isLocalPostgresEnabled()) {
      try {
        const entries = await fs.readdir(this.safeLocalPath(prefix));
        return entries;
      } catch {
        return [];
      }
    }
    const { data, error } = await this.supabase.admin.storage.from(BUCKET).list(prefix);
    if (error) {
      this.logger.error(`listFiles error: ${error.message}`);
      return [];
    }
    return (data ?? []).map((item) => item.name);
  }

  async deleteProjectFiles(userId: string, projectId: string): Promise<void> {
    const prefix = `${userId}/projects/${projectId}/`;
    if (isLocalPostgresEnabled()) {
      await this.localDeleteTree(prefix);
      return;
    }
    await this.deletePrefix(prefix);
  }

  async deleteUserFiles(userId: string): Promise<void> {
    const prefix = `${userId}/`;
    if (isLocalPostgresEnabled()) {
      await this.localDeleteTree(prefix);
      return;
    }
    await this.deletePrefix(prefix);
  }

  private async deletePrefix(prefix: string): Promise<void> {
    await this.ensureBucket();
    const paths: string[] = [];
    let cursor: string | undefined;
    try {
      do {
        const { data, error } = await this.supabase.admin.storage.from(BUCKET).listV2({
          prefix,
          limit: 1000,
          with_delimiter: false,
          cursor,
        });
        if (error) {
          this.logger.error(`deletePrefix listV2 error: ${error.message}`);
          return;
        }
        for (const obj of data?.objects ?? []) {
          if (obj.key) {
            paths.push(obj.key);
          } else if (obj.name) {
            paths.push(obj.name.startsWith(prefix) ? obj.name : `${prefix}${obj.name}`);
          }
        }
        cursor = data?.nextCursor;
      } while (cursor);

      if (!paths.length) return;

      for (const batch of chunk(paths, 100)) {
        const { error } = await this.supabase.admin.storage.from(BUCKET).remove(batch);
        if (error) this.logger.error(`deletePrefix remove error: ${error.message}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`deletePrefix unexpected error: ${msg}`);
    }
  }

  async snapshotPath(userId: string, projectId: string): Promise<string> {
    return this.path(userId, projectId, 'latest.json');
  }
}
