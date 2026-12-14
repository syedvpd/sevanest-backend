import { Client } from 'pg';
import { encryptSensitiveField, isEncryptedField } from '../common/crypto/field-encryption';

/**
 * Idempotent migration script to encrypt existing plaintext `worker_bank_accounts.account_number` rows.
 * Run: `node dist/scripts/encrypt-bank-accounts`
 */
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? '';
  if (!url) {
    throw new Error('DATABASE_URL is required');
  }
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query('BEGIN');
    const { rows } = await db.query<{ id: string; account_number: string }>(
      `SELECT id, account_number FROM worker_bank_accounts`,
    );
    let updated = 0;
    for (const row of rows) {
      if (isEncryptedField(row.account_number)) continue;
      const encrypted = encryptSensitiveField(row.account_number);
      await db.query(`UPDATE worker_bank_accounts SET account_number = $1 WHERE id = $2`, [
        encrypted,
        row.id,
      ]);
      updated++;
    }
    await db.query('COMMIT');
    console.log(
      `Bank account encryption backfill complete: ${updated} updated, ${rows.length - updated} already encrypted.`,
    );
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  } finally {
    await db.end();
  }
}

void main();
