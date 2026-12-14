import {
  decryptSensitiveField,
  encryptSensitiveField,
  isEncryptedField,
} from './field-encryption';

describe('field-encryption (DEF-022)', () => {
  it('encrypts and decrypts a bank account number with AES-256-GCM', () => {
    const plain = '123456789012';
    const enc1 = encryptSensitiveField(plain, 'test-key-material');
    const enc2 = encryptSensitiveField(plain, 'test-key-material');

    expect(isEncryptedField(enc1)).toBe(true);
    expect(enc1).not.toContain(plain);
    expect(enc1).not.toBe(enc2); // unique random IV per encryption
    expect(decryptSensitiveField(enc1, 'test-key-material')).toBe(plain);
  });

  it('passes through legacy plaintext values on decrypt', () => {
    expect(decryptSensitiveField('9876543210', 'test-key-material')).toBe('9876543210');
  });
});
