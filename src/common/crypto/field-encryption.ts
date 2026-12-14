import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

function resolveKey(keyMaterial?: string): Buffer {
  const raw =
    keyMaterial ??
    process.env.BANK_ACCOUNT_ENCRYPTION_KEY ??
    process.env.OTP_HMAC_SECRET ??
    process.env.JWT_ACCESS_SECRET;
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'BANK_ACCOUNT_ENCRYPTION_KEY (or OTP_HMAC_SECRET / JWT_ACCESS_SECRET) must be set in production',
      );
    }
    // Non-production / unit-test fallback so local tests run without extra env setup.
    return createHash('sha256').update('sevanest-dev-field-encryption-key').digest();
  }
  return createHash('sha256').update(raw).digest();
}

export function isEncryptedField(value: string): boolean {
  return value.startsWith(PREFIX);
}

/** Encrypts a sensitive string (e.g. bank account number) using AES-256-GCM. */
export function encryptSensitiveField(plaintext: string, keyMaterial?: string): string {
  if (isEncryptedField(plaintext)) return plaintext;
  const key = resolveKey(keyMaterial);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/** Decrypts an `enc:v1:...` string; returns legacy plaintext values unchanged. */
export function decryptSensitiveField(stored: string, keyMaterial?: string): string {
  if (!isEncryptedField(stored)) return stored;
  const parts = stored.slice(PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted field payload');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = resolveKey(keyMaterial);
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
