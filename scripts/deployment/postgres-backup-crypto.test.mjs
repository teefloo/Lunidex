import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { decryptBackup, encryptBackup } from './postgres-backup-crypto.mjs';

test('AES-GCM backup encryption round-trips and rejects tampering', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lunidex-backup-crypto-'));
  const inputPath = join(directory, 'source.dump');
  const encryptedPath = join(directory, 'source.dump.enc');
  const restoredPath = join(directory, 'restored.dump');
  const tamperedPath = join(directory, 'tampered.dump.enc');
  const rejectedPath = join(directory, 'rejected.dump');
  const previousPassphrase = process.env.BACKUP_ENCRYPTION_PASSPHRASE;
  const previousKeyFile = process.env.BACKUP_ENCRYPTION_KEY_FILE;

  try {
    delete process.env.BACKUP_ENCRYPTION_KEY_FILE;
    process.env.BACKUP_ENCRYPTION_PASSPHRASE = 'synthetic-only-passphrase-2026';
    const contents = Buffer.from('isolated PostgreSQL backup fixture; no user data');
    await writeFile(inputPath, contents);
    await encryptBackup(inputPath, encryptedPath);
    await decryptBackup(encryptedPath, restoredPath);
    assert.deepEqual(await readFile(restoredPath), contents);

    const encrypted = await readFile(encryptedPath);
    encrypted[encrypted.length - 1] = (encrypted[encrypted.length - 1] ?? 0) ^ 1;
    await writeFile(tamperedPath, encrypted);
    await assert.rejects(decryptBackup(tamperedPath, rejectedPath));
    await assert.rejects(readFile(rejectedPath), { code: 'ENOENT' });
  } finally {
    if (previousPassphrase === undefined) delete process.env.BACKUP_ENCRYPTION_PASSPHRASE;
    else process.env.BACKUP_ENCRYPTION_PASSPHRASE = previousPassphrase;
    if (previousKeyFile === undefined) delete process.env.BACKUP_ENCRYPTION_KEY_FILE;
    else process.env.BACKUP_ENCRYPTION_KEY_FILE = previousKeyFile;
    await rm(directory, { recursive: true, force: true });
  }
});
