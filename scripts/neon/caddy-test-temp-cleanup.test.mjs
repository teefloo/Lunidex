import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanupCaddyTestTemporaryDirectory } from './caddy-test-temp-cleanup.mjs';

test('reassigns ownership only for Caddy test data mounts before removing its temp root', () => {
  const calls = [];
  let removed = false;

  cleanupCaddyTestTemporaryDirectory({
    directory: '/tmp/lunidex-caddy-cu-test-root',
    image: 'caddy:2.11.9-alpine',
    owner: '1001:1002',
    run: (...args) => calls.push(args),
    remove: (path, options) => {
      assert.equal(path, '/tmp/lunidex-caddy-cu-test-root');
      assert.deepEqual(options, { recursive: true, force: true });
      removed = true;
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'docker');
  assert.deepEqual(calls[0][1], [
    'run', '--rm', '--user', '0:0',
    '--mount', 'type=bind,source=/tmp/lunidex-caddy-cu-test-root/data,target=/cleanup/data',
    '--mount', 'type=bind,source=/tmp/lunidex-caddy-cu-test-root/data-disabled,target=/cleanup/data-disabled',
    '--entrypoint', '/bin/chown', 'caddy:2.11.9-alpine',
    '-R', '1001:1002', '/cleanup/data', '/cleanup/data-disabled',
  ]);
  assert.equal(removed, true);
});
