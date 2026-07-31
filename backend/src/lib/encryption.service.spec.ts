import { EncryptionService } from './encryption.service';
import { resetEnvCache } from '@/config/env';

const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  E2B_API_KEY: 'e2b-key',
  REDIS_URL: 'redis://localhost:6379',
};

describe('EncryptionService', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...savedEnv, ...BASE_ENV };
    resetEnvCache();
  });

  afterAll(() => {
    process.env = savedEnv;
    resetEnvCache();
  });

  it('round-trips plaintext through encrypt/decrypt', () => {
    process.env.TOKEN_ENCRYPTION_KEY = 'test-encryption-key';
    resetEnvCache();
    const svc = new EncryptionService();

    const cipher = svc.encrypt('sk-live-secret-value');
    expect(cipher).not.toContain('sk-live-secret-value');
    expect(svc.decrypt(cipher)).toBe('sk-live-secret-value');
  });

  it('returns null when decrypting with a different key', () => {
    process.env.TOKEN_ENCRYPTION_KEY = 'key-one';
    resetEnvCache();
    const svcA = new EncryptionService();
    const cipher = svcA.encrypt('secret');

    process.env.TOKEN_ENCRYPTION_KEY = 'key-two';
    resetEnvCache();
    const svcB = new EncryptionService();
    expect(svcB.decrypt(cipher)).toBeNull();
  });

  it('returns null for tampered ciphertext', () => {
    process.env.TOKEN_ENCRYPTION_KEY = 'test-encryption-key';
    resetEnvCache();
    const svc = new EncryptionService();
    const cipher = svc.encrypt('secret');
    const tampered = Buffer.from(cipher, 'base64');
    tampered[tampered.length - 1] ^= 0xff;
    expect(svc.decrypt(tampered.toString('base64'))).toBeNull();
  });

  it('throws in production when TOKEN_ENCRYPTION_KEY is missing', () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_JWT_SECRET = 'a-strong-secret';
    process.env.DATABASE_URL = 'postgres://localhost/db';
    resetEnvCache();
    expect(() => new EncryptionService()).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });
});
