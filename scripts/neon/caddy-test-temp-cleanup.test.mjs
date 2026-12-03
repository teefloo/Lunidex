import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import test from 'node:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  chownCaddyTestTemporaryVolumes,
  cleanupCaddyTestTemporaryDirectory,
} from './caddy-test-temp-cleanup.mjs';

function createCaddyTempRoot() {
  const directory = mkdtempSync(join(tmpdir(), 'lunidex-caddy-cu-cleanup-test-'));
  mkdirSync(join(directory, 'data'));
  mkdirSync(join(directory, 'data-disabled'));
  return directory;
}

test('cleans an mkdtemp Caddy test root and mounts only its two data directories for chown', () => {
  const directory = createCaddyTempRoot();
  const calls = [];
  let removed = false;

  try {
    cleanupCaddyTestTemporaryDirectory({
      directory,
      image: 'caddy:2.11.9-alpine',
      owner: '1001:1002',
      run: (...args) => calls.push(args),
      remove: (path, options) => {
        assert.equal(path, directory);
        assert.deepEqual(options, { recursive: true, force: true });
        rmSync(path, options);
        removed = true;
      },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'docker');
    assert.deepEqual(calls[0][1], [
      'run', '--rm', '--user', '0:0',
      '--mount', `type=bind,source=${join(directory, 'data')},target=/cleanup/data`,
      '--mount', `type=bind,source=${join(directory, 'data-disabled')},target=/cleanup/data-disabled`,
      '--entrypoint', '/bin/chown', 'caddy:2.11.9-alpine',
      '-R', '1001:1002', '/cleanup/data', '/cleanup/data-disabled',
    ]);
    assert.equal(removed, true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('rejects paths outside a direct Caddy mkdtemp child before Docker or removal', () => {
  for (const directory of [
    join(tmpdir(), 'not-a-caddy-test-root'),
    join(tmpdir(), '..', 'outside', 'lunidex-caddy-cu-not-a-child'),
  ]) {
    const run = () => assert.fail('Docker must not receive an out-of-scope path.');
    const remove = () => assert.fail('An out-of-scope path must not be removed.');

    assert.throws(() => cleanupCaddyTestTemporaryDirectory({
      directory,
      image: 'caddy:2.11.9-alpine',
      owner: '1001:1002',
      run,
      remove,
    }), /outside the Caddy test temporary directory scope/);
  }
});

test('gives the runner only the generated data volume before reading its protected log', () => {
  const directory = createCaddyTempRoot();
  const calls = [];

  try {
    chownCaddyTestTemporaryVolumes({
      directory,
      image: 'caddy:2.11.9-alpine',
      owner: '1001:1002',
      volumes: ['data'],
      run: (...args) => calls.push(args),
    });

    expectOnlyDataVolumeWasMounted(calls, directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('rejects an unallowlisted volume before invoking Docker', () => {
  const directory = createCaddyTempRoot();
  const calls = [];

  try {
    assert.throws(() => chownCaddyTestTemporaryVolumes({
      directory,
      image: 'caddy:2.11.9-alpine',
      owner: '1001:1002',
      volumes: ['../../outside'],
      run: (...args) => calls.push(args),
    }), /unknown Caddy test volume/);
    assert.deepEqual(calls, []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('does not conceal a failed ownership change or proceed to remove the directory', () => {
  const directory = createCaddyTempRoot();
  const failure = new Error('docker chown failed');
  const remove = () => assert.fail('Do not remove the temporary directory after chown failure.');

  try {
    assert.throws(() => cleanupCaddyTestTemporaryDirectory({
      directory,
      image: 'caddy:2.11.9-alpine',
      owner: '1001:1002',
      run: () => { throw failure; },
      remove,
    }), failure);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function expectOnlyDataVolumeWasMounted(calls, directory) {
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['docker', [
    'run', '--rm', '--user', '0:0',
    '--mount', `type=bind,source=${join(directory, 'data')},target=/cleanup/data`,
    '--entrypoint', '/bin/chown', 'caddy:2.11.9-alpine',
    '-R', '1001:1002', '/cleanup/data',
  ]]);
  assert(!calls[0][1].some((argument) => String(argument).includes('data-disabled')));
}
