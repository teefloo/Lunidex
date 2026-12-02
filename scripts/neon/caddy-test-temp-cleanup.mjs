import { lstatSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const TEMP_DIRECTORY_PREFIX = 'lunidex-caddy-cu-';

function assertCaddyTestTemporaryDirectory(directory) {
  const resolvedDirectory = resolve(directory);
  if (
    dirname(resolvedDirectory) !== resolve(tmpdir())
    || !basename(resolvedDirectory).startsWith(TEMP_DIRECTORY_PREFIX)
  ) {
    throw new Error('Refusing to clean a path outside the Caddy test temporary directory scope.');
  }

  for (const path of [resolvedDirectory, join(resolvedDirectory, 'data'), join(resolvedDirectory, 'data-disabled')]) {
    let childStat;
    try {
      childStat = lstatSync(path);
    } catch {
      throw new Error('Refusing to clean an incomplete Caddy test temporary directory.');
    }
    if (!childStat.isDirectory() || childStat.isSymbolicLink()) {
      throw new Error('Refusing to clean a non-directory Caddy test volume.');
    }
  }
  return resolvedDirectory;
}

/**
 * Caddy runs as root in the integration container and may leave root-owned log
 * files. Reassign only the two mkdtemp-owned data directories to this runner
 * before Node recursively removes the temporary test directory.
 */
export function cleanupCaddyTestTemporaryDirectory({ directory, image, owner, run, remove = rmSync }) {
  const resolvedDirectory = assertCaddyTestTemporaryDirectory(directory);
  if (!/^\d+:\d+$/.test(owner)) {
    throw new Error('Refusing to change temporary file ownership to an invalid runner ID.');
  }
  run('docker', [
    'run', '--rm', '--user', '0:0',
    '--mount', `type=bind,source=${join(resolvedDirectory, 'data')},target=/cleanup/data`,
    '--mount', `type=bind,source=${join(resolvedDirectory, 'data-disabled')},target=/cleanup/data-disabled`,
    '--entrypoint', '/bin/chown', image,
    '-R', owner, '/cleanup/data', '/cleanup/data-disabled',
  ]);
  remove(resolvedDirectory, { recursive: true, force: true });
}
