import { rmSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Caddy runs as root in the integration container and may leave root-owned log
 * files. Reassign only the two mkdtemp-owned data directories to this runner
 * before Node recursively removes the temporary test directory.
 */
export function cleanupCaddyTestTemporaryDirectory({ directory, image, owner, run, remove = rmSync }) {
  run('docker', [
    'run', '--rm', '--user', '0:0',
    '--mount', `type=bind,source=${join(directory, 'data')},target=/cleanup/data`,
    '--mount', `type=bind,source=${join(directory, 'data-disabled')},target=/cleanup/data-disabled`,
    '--entrypoint', '/bin/chown', image,
    '-R', owner, '/cleanup/data', '/cleanup/data-disabled',
  ]);
  remove(directory, { recursive: true, force: true });
}
