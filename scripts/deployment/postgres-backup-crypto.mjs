import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, chmod, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';

const MAGIC = Buffer.from('LUNIGCM1');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + SALT_BYTES + IV_BYTES;
const PBKDF2_ITERATIONS = 600_000;

function getSecret() {
  if (process.env.BACKUP_ENCRYPTION_KEY_FILE) {
    const secret = readFile(process.env.BACKUP_ENCRYPTION_KEY_FILE);
    return secret;
  }
  const passphrase = process.env.BACKUP_ENCRYPTION_PASSPHRASE;
  if (!passphrase || passphrase.length < 16) {
    throw new Error('Provide a backup encryption secret of at least 16 characters.');
  }
  return Buffer.from(passphrase, 'utf8');
}

async function deriveKey(salt) {
  return pbkdf2Sync(await getSecret(), salt, PBKDF2_ITERATIONS, 32, 'sha256');
}

export async function encryptBackup(inputPath, outputPath) {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = await deriveKey(salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  const header = Buffer.concat([MAGIC, salt, iv]);
  const temporaryPath = `${outputPath}.partial-${process.pid}-${randomBytes(4).toString('hex')}`;

  try {
    await writeFile(temporaryPath, header, { mode: 0o600, flag: 'wx' });
    await pipeline(
      createReadStream(inputPath),
      cipher,
      createWriteStream(temporaryPath, { flags: 'a', mode: 0o600 }),
    );
    await appendFile(temporaryPath, cipher.getAuthTag());
    await rename(temporaryPath, outputPath);
    await chmod(outputPath, 0o600);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

export async function decryptBackup(inputPath, outputPath) {
  const fileInfo = await stat(inputPath);
  if (fileInfo.size <= HEADER_BYTES + TAG_BYTES) throw new Error('Encrypted backup is too short.');
  const header = Buffer.alloc(HEADER_BYTES);
  const handle = await open(inputPath, 'r');
  try {
    await handle.read(header, 0, HEADER_BYTES, 0);
  } finally {
    await handle.close();
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Encrypted backup format is not recognized.');

  const saltStart = MAGIC.length;
  const ivStart = saltStart + SALT_BYTES;
  const salt = header.subarray(saltStart, ivStart);
  const iv = header.subarray(ivStart, HEADER_BYTES);
  const tag = Buffer.alloc(TAG_BYTES);
  const tagHandle = await open(inputPath, 'r');
  try {
    await tagHandle.read(tag, 0, TAG_BYTES, fileInfo.size - TAG_BYTES);
  } finally {
    await tagHandle.close();
  }

  const decipher = createDecipheriv('aes-256-gcm', await deriveKey(salt), iv, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(tag);
  const temporaryPath = `${outputPath}.partial-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    await pipeline(
      createReadStream(inputPath, { start: HEADER_BYTES, end: fileInfo.size - TAG_BYTES - 1 }),
      decipher,
      createWriteStream(temporaryPath, { flags: 'wx', mode: 0o600 }),
    );
    await rename(temporaryPath, outputPath);
    await chmod(outputPath, 0o600);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

async function main() {
  const [operation, inputPath, outputPath] = process.argv.slice(2);
  if (!['encrypt', 'decrypt'].includes(operation) || !inputPath || !outputPath) {
    throw new Error('Usage: postgres-backup-crypto.mjs <encrypt|decrypt> <input-file> <output-file>');
  }
  if (operation === 'encrypt') await encryptBackup(inputPath, outputPath);
  else await decryptBackup(inputPath, outputPath);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Backup encryption failed.');
    process.exitCode = 1;
  });
}
