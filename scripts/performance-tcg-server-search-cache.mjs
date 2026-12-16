#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vitest = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');
const result = spawnSync(process.execPath, [
  vitest,
  'run',
  'src/lib/api/tcg-server-cache.benchmark.test.ts',
  '--reporter=dot',
], {
  cwd: root,
  env: { ...process.env, LUNIDEX_PERF_BENCHMARK: '1' },
  stdio: 'inherit',
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
