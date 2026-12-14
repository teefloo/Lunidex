import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parsePostgresConnectionString, writePostgresServiceFiles } from './postgres-connection-service.mjs';

test('parses a Neon-style URI without losing libpq options', () => {
  const parsed = parsePostgresConnectionString(
    'postgresql://user%40lunidex:p%3Ass%5Cword@ep-example.eu-central-1.aws.neon.tech:5433/lunidex%20db?sslmode=require&channel_binding=require&application_name=lunidex-backup',
  );

  assert.equal(parsed.host, 'ep-example.eu-central-1.aws.neon.tech');
  assert.equal(parsed.port, '5433');
  assert.equal(parsed.database, 'lunidex db');
  assert.equal(parsed.user, 'user@lunidex');
  assert.equal(parsed.password, 'p:ss\\word');
  assert.equal(parsed.parameters.get('sslmode'), 'require');
  assert.equal(parsed.parameters.get('channel_binding'), 'require');
});

test('creates mode-0600 service and pass files without putting the password in the service file', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lunidex-pg-service-'));
  try {
    const result = await writePostgresServiceFiles(
      'postgresql://backup:pw%3Awith%5Cslash@db.example.test/lunidex?sslmode=require',
      directory,
    );
    const serviceContents = await readFile(result.serviceFile, 'utf8');
    const passwordContents = await readFile(result.passwordFile, 'utf8');
    const serviceMode = (await stat(result.serviceFile)).mode & 0o777;
    const passwordMode = (await stat(result.passwordFile)).mode & 0o777;

    assert.equal(result.serviceName, 'lunidex_backup');
    assert.match(serviceContents, /\[lunidex_backup\]/u);
    assert.match(serviceContents, /sslmode=require/u);
    assert.doesNotMatch(serviceContents, /pw/u);
    assert.match(passwordContents, /^db\.example\.test:5432:lunidex:backup:pw\\:with\\\\slash\n$/u);
    assert.equal(serviceMode, 0o600);
    assert.equal(passwordMode, 0o600);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('uses localhost for password-file matching when the URI selects a local socket', () => {
  const parsed = parsePostgresConnectionString('postgresql:///lunidex?user=backup');
  assert.equal(parsed.host, '');
  assert.equal(parsed.parameters.get('dbname'), 'lunidex');
  assert.equal(parsed.parameters.get('user'), 'backup');
});

test('rejects duplicate, unsupported, wildcard, or line-breaking connection data', () => {
  assert.throws(() => parsePostgresConnectionString('postgres://u:p@db.example/lunidex?sslmode=require&sslmode=verify-full'), /duplicated/u);
  assert.throws(() => parsePostgresConnectionString('postgres://u:p@db.example/lunidex?unknown=1'), /unsupported/u);
  assert.throws(() => parsePostgresConnectionString('postgres://u:p@*.example/lunidex'), /wildcard/u);
  assert.throws(() => parsePostgresConnectionString('postgres://u:p%0Asecret@db.example/lunidex'), /control character/u);
});
