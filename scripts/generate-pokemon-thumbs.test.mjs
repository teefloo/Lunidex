import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { runGeneration } from './generate-pokemon-thumbs.mjs';

const SCRIPT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'generate-pokemon-thumbs.mjs');

async function makeTempWorkspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'lunidex-thumbs-test-'));
  const outputDir = path.join(root, 'assets', 'pokemon-thumbs');
  const manifestPath = path.join(root, 'src', 'lib', 'pokemon-thumb-manifest.ts');
  await mkdir(outputDir, { recursive: true });
  await mkdir(path.dirname(manifestPath), { recursive: true });
  return { root, outputDir, manifestPath };
}

async function assertNoResiduals(dir) {
  const entries = await readdir(dir);
  const residuals = entries.filter(
    (name) =>
      name.startsWith('.pokemon-thumbs-staging-') ||
      name.startsWith('.pokemon-thumbs-backup-') ||
      name.includes('.tmp-'),
  );
  assert.deepEqual(residuals, [], `Unexpected residual entries in ${dir}: ${residuals.join(', ')}`);
}

test('leaves existing output and manifest untouched on download failure', async () => {
  const { root, outputDir, manifestPath } = await makeTempWorkspace();
  const sentinelFile = path.join(outputDir, 'sentinel.webp');
  const sentinelManifest = '// sentinel manifest\n';
  await writeFile(sentinelFile, 'keep-me');
  await writeFile(manifestPath, sentinelManifest, 'utf8');

  try {
    await assert.rejects(
      () =>
        runGeneration({
          ids: [1, 2],
          outputDir,
          manifestPath,
          concurrency: 2,
          fetchArtwork: async () => {
            throw new Error('simulated network failure');
          },
        }),
      /Generation failed/,
    );

    assert.equal(await readFile(sentinelFile, 'utf8'), 'keep-me');
    assert.equal(await readFile(manifestPath, 'utf8'), sentinelManifest);
    await assertNoResiduals(path.dirname(outputDir));
    await assertNoResiduals(path.dirname(manifestPath));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('leaves existing output and manifest untouched on corrupt image bytes', async () => {
  const { root, outputDir, manifestPath } = await makeTempWorkspace();
  const sentinelFile = path.join(outputDir, 'sentinel.webp');
  const sentinelManifest = '// sentinel manifest\n';
  await writeFile(sentinelFile, 'keep-me');
  await writeFile(manifestPath, sentinelManifest, 'utf8');

  try {
    await assert.rejects(
      () =>
        runGeneration({
          ids: [1],
          outputDir,
          manifestPath,
          concurrency: 1,
          fetchArtwork: async () => Buffer.from('not-a-valid-png-image'),
        }),
      /Generation failed/,
    );

    assert.equal(await readFile(sentinelFile, 'utf8'), 'keep-me');
    assert.equal(await readFile(manifestPath, 'utf8'), sentinelManifest);
    await assertNoResiduals(path.dirname(outputDir));
    await assertNoResiduals(path.dirname(manifestPath));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('uses no hardcoded /Users/ path and only writes stats when statsPath is provided', async () => {
  const source = await readFile(SCRIPT_PATH, 'utf8');
  assert.equal(source.includes('/Users/'), false, 'Generator must not hardcode /Users/ paths');

  const pngBuffer = await sharp({
    create: {
      width: 16,
      height: 16,
      channels: 4,
      background: { r: 255, g: 0, b: 0, alpha: 1 },
    },
  })
    .png()
    .toBuffer();

  const { root, outputDir, manifestPath } = await makeTempWorkspace();
  const statsPath = path.join(root, 'reports', 'stats.json');

  try {
    // Omitted statsPath: must not create stats file
    await runGeneration({
      ids: [25],
      outputDir,
      manifestPath,
      concurrency: 1,
      fetchArtwork: async () => pngBuffer,
    });
    await assert.rejects(() => stat(statsPath), { code: 'ENOENT' });

    // Explicit statsPath: must create valid stats JSON
    const returnedStats = await runGeneration({
      ids: [25],
      outputDir,
      manifestPath,
      statsPath,
      concurrency: 1,
      fetchArtwork: async () => pngBuffer,
    });
    const writtenStats = JSON.parse(await readFile(statsPath, 'utf8'));
    assert.equal(writtenStats.totalRequested, 1);
    assert.equal(writtenStats.verifiedCount, 1);
    assert.equal(returnedStats.verifiedCount, 1);
    await assertNoResiduals(path.dirname(outputDir));
    await assertNoResiduals(path.dirname(manifestPath));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
