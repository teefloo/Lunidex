import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '../..');
const image = 'caddy:2.11.9-alpine';
const probeValues = [
  'private-path-probe-9c2b',
  'private-query-probe-9c2b',
  'private-cookie-probe-9c2b',
  'private-auth-probe-9c2b',
  'private-body-probe-9c2b',
  '203.0.113.99',
];

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
}

function findFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not reserve a local test port.'));
        return;
      }
      const { port } = address;
      server.close((error) => error ? reject(error) : resolvePort(port));
    });
  });
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const version = run('docker', ['run', '--rm', '--entrypoint', 'caddy', image, 'version']).trim();
assert(/v?2\.11\.9(?:\s|$)/.test(version), `Unexpected Caddy image version: ${version}`);

const temporaryDirectory = mkdtempSync(join(tmpdir(), 'lunidex-caddy-cu-'));
const containerName = `lunidex-caddy-cu-${process.pid}`;
const dataDirectory = join(temporaryDirectory, 'data');
const caddyfilePath = join(temporaryDirectory, 'Caddyfile');
const accessLogPath = join(dataDirectory, 'lunidex-cu-access.json');
mkdirSync(dataDirectory, { mode: 0o700 });
chmodSync(dataDirectory, 0o700);

let containerStarted = false;
try {
  const productionCaddyfile = readFileSync(join(root, 'deploy/production/Caddyfile.production'), 'utf8');
  const testCaddyfile = productionCaddyfile
    .replace('{\n\tservers {', '{\n\tauto_https off\n\tservers {')
    .replace('lunidex-production-app:3000', '127.0.0.1:1')
    .replace('app:3000', '127.0.0.1:1');
  assert(testCaddyfile !== productionCaddyfile, 'Could not derive isolated test config from production Caddyfile.');
  writeFileSync(caddyfilePath, testCaddyfile, { mode: 0o600 });

  const telemetryStartedAt = Math.floor(Date.now() / 1000);
  const telemetryExpiresAt = telemetryStartedAt + 60 * 60;
  const environment = [
    'LUNIDEX_HOSTNAMES=isolated-test.invalid',
    'CLOUDFLARE_TRUSTED_PROXIES=127.0.0.1/32 ::1/128',
    'LUNIDEX_CU_TELEMETRY_ENABLED=true',
    `LUNIDEX_CU_TELEMETRY_STARTED_AT=${telemetryStartedAt}`,
    `LUNIDEX_CU_TELEMETRY_EXPIRES_AT=${telemetryExpiresAt}`,
  ];
  const volumeArguments = [
    '--mount', `type=bind,source=${caddyfilePath},target=/etc/caddy/Caddyfile,readonly`,
    '--mount', `type=bind,source=${dataDirectory},target=/data`,
  ];

  run('docker', [
    'run', '--rm', '--entrypoint', 'caddy', ...environment.flatMap((entry) => ['--env', entry]),
    ...volumeArguments, image, 'validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile',
  ]);

  const port = await findFreePort();
  run('docker', [
    'run', '--detach', '--name', containerName,
    '--publish', `127.0.0.1:${port}:80`,
    ...environment.flatMap((entry) => ['--env', entry]),
    ...volumeArguments,
    image,
  ]);
  containerStarted = true;

  let ready = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      run('curl', ['--silent', '--show-error', '--max-time', '1', '--output', '/dev/null',
        '--write-out', '%{http_code}', '--header', 'Host: lunidex.app', `http://127.0.0.1:${port}/`]);
      ready = true;
      break;
    } catch {
      await delay(250);
    }
  }
  assert(ready, 'Isolated Caddy listener did not become ready.');

  run('curl', [
    '--silent', '--show-error', '--max-time', '3', '--output', '/dev/null',
    '--header', 'Host: lunidex.app',
    '--header', 'User-Agent: LunidexPrivacyProbeBot/1.0',
    '--header', 'Cookie: session=private-cookie-probe-9c2b',
    '--header', 'Authorization: Bearer private-auth-probe-9c2b',
    '--header', 'X-Forwarded-For: 203.0.113.99',
    `http://127.0.0.1:${port}/en/tcg/sealed/market/private-path-probe-9c2b?token=private-query-probe-9c2b`,
  ]);
  run('curl', [
    '--silent', '--show-error', '--max-time', '3', '--output', '/dev/null',
    '--request', 'POST', '--data-binary', 'private-body-probe-9c2b',
    '--header', 'Host: lunidex.app',
    '--header', 'User-Agent: HermesPrivacyProbe/1.0',
    '--header', 'Cookie: session=private-cookie-probe-9c2b',
    '--header', 'Authorization: Bearer private-auth-probe-9c2b',
    '--header', 'X-Forwarded-For: 203.0.113.99',
    `http://127.0.0.1:${port}/api/auth/get-session?token=private-query-probe-9c2b`,
  ]);

  let logText = '';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      logText = readFileSync(accessLogPath, 'utf8');
      if (logText.trim().split('\n').length >= 2) break;
    } catch {
      // Wait until Caddy has created and flushed its configured access log.
    }
    await delay(100);
  }
  const records = logText.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert(records.length >= 2, 'Expected two isolated telemetry access log records.');
  assert((statSync(accessLogPath).mode & 0o777) === 0o600, 'Caddy access log file mode is not 0600.');

  const serialized = JSON.stringify(records);
  assert(!probeValues.some((value) => serialized.includes(value)), 'Caddy access log retained a probe path, IP, header, token, or body value.');

  const forbiddenKeys = new Set([
    'uri', 'remote_ip', 'remote_port', 'client_ip', 'headers', 'tls', 'body', 'body_base64',
    'resp_headers', 'user_id', 'size', 'bytes_read',
  ]);
  function containsForbiddenKey(value) {
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value).some(([key, child]) => forbiddenKeys.has(key) || containsForbiddenKey(child));
  }
  assert(!records.some(containsForbiddenKey), 'Caddy access log retained a private request field.');

  const labels = records.map((record) => ({
    route: record.route_family,
    method: record.http_method,
    traffic: record.traffic_class,
  }));
  assert(labels.some((label) => label.route === 'sealed_market_page'
    && label.method === 'GET' && label.traffic === 'automated'), 'The page request did not produce the expected static allowlisted labels.');
  assert(labels.some((label) => label.route === 'neon_auth_api'
    && label.method === 'POST' && label.traffic === 'external_hermes'), 'The Auth request did not produce the expected static allowlisted labels.');

  console.log('Caddy 2.11.9 accepted the production config and emitted only sanitized, allowlisted telemetry labels.');
} finally {
  if (containerStarted) {
    try { run('docker', ['rm', '--force', containerName]); } catch { /* Ensure temp cleanup even if Docker is unavailable. */ }
  }
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
