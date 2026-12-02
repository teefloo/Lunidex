import { lstatSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const TEMP_DIRECTORY_PREFIX = 'lunidex-caddy-cu-';
const ALLOWED_VOLUME_NAMES = new Set(['data', 'data-disabled']);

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
 * files. Reassign only explicitly selected, allowlisted mkdtemp data volumes
 * to this runner before reading test output or removing the temporary root.
 */
export function chownCaddyTestTemporaryVolumes({ directory, image, owner, volumes, run }) {
  const resolvedDirectory = assertCaddyTestTemporaryDirectory(directory);
  if (!/^\d+:\d+$/.test(owner)) {
    throw new Error('Refusing to change temporary file ownership to an invalid runner ID.');
  }
  if (!Array.isArray(volumes) || volumes.length === 0 || volumes.some((name) => !ALLOWED_VOLUME_NAMES.has(name))) {
    throw new Error('Refusing to change ownership of an unknown Caddy test volume.');
  }
  const volumeArguments = volumes.flatMap((name) => [
    '--mount', `type=bind,source=${join(resolvedDirectory, name)},target=/cleanup/${name}`,
  ]);
  const volumeTargets = volumes.map((name) => `/cleanup/${name}`);
  run('docker', [
    'run', '--rm', '--user', '0:0',
    ...volumeArguments,
    '--entrypoint', '/bin/chown', image,
    '-R', owner, ...volumeTargets,
  ]);
  return resolvedDirectory;
}

export function cleanupCaddyTestTemporaryDirectory({ directory, image, owner, run, remove = rmSync }) {
  const resolvedDirectory = chownCaddyTestTemporaryVolumes({
    directory,
    image,
    owner,
    volumes: ['data', 'data-disabled'],
    run,
  });
  remove(resolvedDirectory, { recursive: true, force: true });
}
