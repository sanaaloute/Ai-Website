import { Injectable, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { env } from '@/config/env';

@Injectable()
export class EncryptionService {
  /**
   * Versioned payload prefix: new ciphertexts are stored as
   * `enc:v1:<base64(iv|authTag|data)>`. The prefix lets readers distinguish
   * encrypted values from plaintext at a glance (e.g. admin-managed AI keys)
   * and leaves room for future key rotation (enc:v2, ...).
   */
  static readonly PREFIX = 'enc:v1:';

  private readonly logger = new Logger(EncryptionService.name);
  private readonly key: Buffer;

  constructor() {
    const raw = env().tokenEncryptionKey;
    if (raw) {
      // Accept a 32-byte base64, hex, or arbitrary string (hashed to 32 bytes).
      let buf = Buffer.from(raw, 'base64');
      if (buf.length !== 32) {
        buf = Buffer.from(raw, 'hex');
      }
      if (buf.length !== 32) {
        buf = createHash('sha256').update(raw).digest();
      }
      this.key = buf;
    } else {
      if (env().nodeEnv === 'production') {
        throw new Error(
          'TOKEN_ENCRYPTION_KEY is not set. Refusing to derive an encryption key from ' +
            'ADMIN_JWT_SECRET in production; set a dedicated TOKEN_ENCRYPTION_KEY.',
        );
      }
      this.logger.warn(
        'TOKEN_ENCRYPTION_KEY is not set; falling back to a key derived from ADMIN_JWT_SECRET. ' +
          'Set a dedicated TOKEN_ENCRYPTION_KEY in production.',
      );
      this.key = createHash('sha256').update(env().adminJwtSecret).digest();
    }
  }

  encrypt(plainText: string): string {
    const iv = randomBytes(16);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return EncryptionService.PREFIX + Buffer.concat([iv, authTag, encrypted]).toString('base64');
  }

  /**
   * Decrypts both versioned (`enc:v1:...`) and legacy unprefixed payloads —
   * integration tokens written before the prefix was introduced still decode.
   */
  decrypt(cipherText: string): string | null {
    try {
      const raw = cipherText.startsWith(EncryptionService.PREFIX)
        ? cipherText.slice(EncryptionService.PREFIX.length)
        : cipherText;
      const data = Buffer.from(raw, 'base64');
      const iv = data.subarray(0, 16);
      const authTag = data.subarray(16, 32);
      const encrypted = data.subarray(32);
      const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAuthTag(authTag);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    } catch (err) {
      this.logger.warn(`Token decryption failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}
