import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
  chmodSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import {
  chownCaddyTestTemporaryVolumes,
  cleanupCaddyTestTemporaryDirectory,
} from './caddy-test-temp-cleanup.mjs';
import { CADDY_ROUTE_FAMILIES } from './summarize-cu-access-logs.mjs';

const root = resolve(import.meta.dirname, '../..');
const image = 'caddy:2.11.9-alpine';
const READINESS_ATTEMPTS = 60;
const READINESS_DELAY_MS = 500;
const probeValues = [
  'private-path-probe-9c2b',
  'private-query-probe-9c2b',
  'private-cookie-probe-9c2b',
  'private-auth-probe-9c2b',
  'private-body-probe-9c2b',
  'private-key-probe-9c2b',
  'private-card-probe-9c2b',
  'private-collection-probe-9c2b',
  'private-token-probe-9c2b',
  'private-transaction-probe-9c2b',
  'private-product-probe-9c2b',
  'private-profile-probe-9c2b',
  'private-sitemap-probe-9c2b',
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

function safeFieldShape(value, allowlistedValues) {
  const emptyString = typeof value === 'string' && value.length === 0;
  if (typeof value === 'string') {
    return {
      classification: allowlistedValues.includes(value) ? 'allowlisted' : 'non_allowlisted_string',
      emptyString,
    };
  }
  if (value === null) return { classification: 'null', emptyString: false };
  if (typeof value === 'boolean') return { classification: 'boolean', emptyString: false };
  if (typeof value === 'number') return { classification: 'number', emptyString: false };
  if (typeof value === 'undefined') return { classification: 'missing', emptyString: false };
  return { classification: 'object', emptyString: false };
}

function sanitizeContainerLogExcerpt(rawLogs) {
  const safeLines = [];
  let redactedLines = 0;
  for (const line of rawLogs.split('\n')) {
    if (probeValues.some((value) => line.includes(value))
      || /"(?:request|uri|headers|cookie|authorization|body|query)"|\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\//i.test(line)) {
      redactedLines += 1;
      continue;
    }
    safeLines.push(line.replace(/https?:\/\/\S+/g, '[URL redacted]'));
  }
  if (redactedLines > 0) safeLines.push(`[redacted ${redactedLines} request-related log lines]`);
  return safeLines.join('\n') || '(empty)';
}

function safeContainerLogExcerpt(name) {
  try {
    return sanitizeContainerLogExcerpt(run('docker', ['logs', '--tail', '100', name]).trim());
  } catch (error) {
    const stderr = error && typeof error === 'object' && 'stderr' in error
      ? String(error.stderr ?? '').trim()
      : '';
    return sanitizeContainerLogExcerpt(stderr || '(docker logs command failed)');
  }
}

function safeDataDirectorySummary(directory) {
  try {
    const directoryStat = lstatSync(directory);
    const directoryMode = (directoryStat.mode & 0o777).toString(8).padStart(3, '0');
    const entries = readdirSync(directory)
      .filter((name) => name.startsWith('lunidex-cu-access.json'))
      .map((name) => {
        const entryStat = lstatSync(join(directory, name));
        const type = entryStat.isSymbolicLink() ? 'symlink' : entryStat.isFile() ? 'file' : 'other';
        const mode = (entryStat.mode & 0o777).toString(8).padStart(3, '0');
        return `${name}: type=${type} mode=${mode} uid=${entryStat.uid} gid=${entryStat.gid} size=${entryStat.size}`;
      });
    return `directory: type=${directoryStat.isDirectory() ? 'directory' : 'other'} `
      + `mode=${directoryMode} uid=${directoryStat.uid} gid=${directoryStat.gid}; `
      + `entries=[${entries.join('; ') || 'none'}]`;
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unavailable';
    return `directory metadata unavailable (${code})`;
  }
}

function readContainerFailureDiagnostics(name, dataDirectory) {
  let state = '(unavailable)';
  try {
    state = run('docker', ['inspect', '--format', '{{json .State}}', name]).trim() || '(empty)';
  } catch (error) {
    const stderr = error && typeof error === 'object' && 'stderr' in error
      ? String(error.stderr ?? '').trim()
      : '';
    state = `(inspect failed${stderr ? `: ${stderr}` : ''})`;
  }
  return `\nContainer state: ${state}\nContainer logs (last 100 safe lines):\n`
    + `${safeContainerLogExcerpt(name)}\n/data metadata only: ${safeDataDirectorySummary(dataDirectory)}`;
}

const version = run('docker', ['run', '--rm', '--entrypoint', 'caddy', image, 'version']).trim();
assert(/v?2\.11\.9(?:\s|$)/.test(version), `Unexpected Caddy image version: ${version}`);

const temporaryDirectory = mkdtempSync(join(tmpdir(), 'lunidex-caddy-cu-'));
const containerName = `lunidex-caddy-cu-${process.pid}`;
const disabledContainerName = `${containerName}-disabled`;
const dataDirectory = join(temporaryDirectory, 'data');
const disabledDataDirectory = join(temporaryDirectory, 'data-disabled');
const caddyfilePath = join(temporaryDirectory, 'Caddyfile');
const accessLogPath = join(dataDirectory, 'lunidex-cu-access.json');
mkdirSync(dataDirectory, { mode: 0o700 });
chmodSync(dataDirectory, 0o700);
mkdirSync(disabledDataDirectory, { mode: 0o700 });
chmodSync(disabledDataDirectory, 0o700);

let containerStarted = false;
let disabledContainerStarted = false;
try {
  const productionCaddyfile = readFileSync(join(root, 'deploy/production/Caddyfile.production'), 'utf8');
  assert(/roll_size\s+5MiB\b/.test(productionCaddyfile), 'Caddy telemetry file size must stay capped at 5 MiB.');
  assert(/roll_minutes\s+0\s+30\b/.test(productionCaddyfile), 'Caddy telemetry must rotate at least every 30 minutes.');
  assert(/roll_keep\s+96\b/.test(productionCaddyfile), 'Caddy telemetry must retain at most 96 rolled files for a 48-hour window.');
  assert(/roll_keep_for\s+48h\b/.test(productionCaddyfile), 'Caddy telemetry rolled files must expire after 48 hours.');
  assert(productionCaddyfile.includes('output file /data/lunidex-cu-access.json'),
    'Caddy must write active telemetry to the bounded local file sink.');
  assert(/request\s+delete/.test(productionCaddyfile),
    'Caddy must remove the complete request object before writing an access record.');
  const productionCompose = readFileSync(join(root, 'compose.yaml'), 'utf8');
  assert(/LUNIDEX_CU_TELEMETRY_ENABLED:\s*\$\{LUNIDEX_CU_TELEMETRY_ENABLED:-false\}/.test(productionCompose),
    'Compose must keep telemetry disabled by default.');
  const testCaddyfile = productionCaddyfile
    .replace('{\n\tservers {', '{\n\tauto_https off\n\tservers {')
    .replace('lunidex.app, www.lunidex.app {', 'http://lunidex.app, http://www.lunidex.app {')
    .replace('lunidex-production-app:3000', '127.0.0.1:1')
    .replace('app:3000', '127.0.0.1:1');
  assert(testCaddyfile !== productionCaddyfile, 'Could not derive isolated test config from production Caddyfile.');
  assert(testCaddyfile.includes('http://lunidex.app, http://www.lunidex.app {'),
    'The isolated production-host test block must bind explicitly to HTTP port 80.');
  assert(testCaddyfile.includes('{$LUNIDEX_HOSTNAMES} {'),
    'The environment-hostname site block must remain separate for isolated test routing.');
  assert(testCaddyfile.includes('~^/(en|fr|es|de|it|ja|ko|zh)/tcg/sealed/market(/.*)?$ sealed_market_page'),
    'The isolated Caddyfile must retain the localized sealed-market route-family regex.');
  assert(testCaddyfile.includes('~(?i)(bot|crawler|spider|slurp) automated'),
    'The isolated Caddyfile must retain the static crawler traffic-class matcher.');
  writeFileSync(caddyfilePath, testCaddyfile, { mode: 0o600 });

  const telemetryStartedAt = Math.floor(Date.now() / 1000);
  const telemetryExpiresAt = telemetryStartedAt + 24 * 60 * 60;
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

  const disabledEnvironment = [
    'LUNIDEX_HOSTNAMES=isolated-test.invalid',
    'CLOUDFLARE_TRUSTED_PROXIES=127.0.0.1/32 ::1/128',
    'LUNIDEX_CU_TELEMETRY_ENABLED=false',
    'LUNIDEX_CU_TELEMETRY_STARTED_AT=0',
    'LUNIDEX_CU_TELEMETRY_EXPIRES_AT=0',
  ];
  const disabledVolumeArguments = [
    '--mount', `type=bind,source=${caddyfilePath},target=/etc/caddy/Caddyfile,readonly`,
    '--mount', `type=bind,source=${disabledDataDirectory},target=/data`,
  ];

  run('docker', [
    'run', '--rm', '--entrypoint', 'caddy', ...disabledEnvironment.flatMap((entry) => ['--env', entry]),
    ...disabledVolumeArguments, image, 'validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile',
  ]);

  const disabledPort = await findFreePort();
  run('docker', [
    'run', '--detach', '--name', disabledContainerName,
    '--publish', `127.0.0.1:${disabledPort}:80`,
    ...disabledEnvironment.flatMap((entry) => ['--env', entry]),
    ...disabledVolumeArguments,
    image,
  ]);
  disabledContainerStarted = true;

  let disabledReady = false;
  let lastDisabledProbeError = '';
  for (let attempt = 0; attempt < READINESS_ATTEMPTS; attempt += 1) {
    try {
      run('curl', ['--silent', '--show-error', '--max-time', '1', '--output', '/dev/null',
        '--header', 'Host: lunidex.app', `http://127.0.0.1:${disabledPort}/`]);
      disabledReady = true;
      break;
    } catch (error) {
      lastDisabledProbeError = error instanceof Error ? error.message : String(error);
      await delay(READINESS_DELAY_MS);
    }
  }
  if (!disabledReady) {
    throw new Error(
      `Isolated Caddy listener with telemetry disabled did not become ready after `
      + `${READINESS_ATTEMPTS * READINESS_DELAY_MS}ms. Last plain readiness-probe error: `
      + `${lastDisabledProbeError}${readContainerFailureDiagnostics(disabledContainerName, disabledDataDirectory)}`,
    );
  }
  await delay(100);
  const disabledAccessLogPath = join(disabledDataDirectory, 'lunidex-cu-access.json');
  assert(!existsSync(disabledAccessLogPath) || statSync(disabledAccessLogPath).size === 0,
    'Caddy wrote an access record while telemetry was disabled.');
  const disabledLogs = run('docker', ['logs', disabledContainerName]);
  assert(!/route_family|http_method|traffic_class/.test(disabledLogs),
    'Caddy emitted telemetry labels while telemetry was disabled.');
  run('docker', ['rm', '--force', disabledContainerName]);
  disabledContainerStarted = false;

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
  for (let attempt = 0; attempt < READINESS_ATTEMPTS; attempt += 1) {
    try {
      run('curl', ['--silent', '--show-error', '--max-time', '1', '--output', '/dev/null',
        '--write-out', '%{http_code}', '--header', 'Host: lunidex.app', `http://127.0.0.1:${port}/`]);
      ready = true;
      break;
    } catch {
      await delay(READINESS_DELAY_MS);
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

  const dynamicRouteProbes = [
    '/api/account/api-keys/private-key-probe-9c2b',
    '/api/tcg/price-history/private-card-probe-9c2b',
    '/api/tcg/custom-collections/private-collection-probe-9c2b/share',
    '/api/tcg/showcase/private-token-probe-9c2b',
    '/api/v1/sealed/transactions/private-transaction-probe-9c2b/void',
    '/api/tcg/sealed/transactions/private-transaction-probe-9c2b/void',
    '/api/tcg/sealed/products/private-product-probe-9c2b',
    '/u/private-profile-probe-9c2b',
    '/fr/u/private-profile-probe-9c2b',
    '/sitemap.xml',
    '/sitemaps/private-sitemap-probe-9c2b.xml',
    '/',
    '/en/',
    '/fr/',
    '/es/',
    '/de/',
    '/it/',
    '/ja/',
    '/ko/',
    '/zh/',
  ];
  for (const path of dynamicRouteProbes) {
    run('curl', [
      '--silent', '--show-error', '--max-time', '3', '--output', '/dev/null',
      '--header', 'Host: lunidex.app',
      `http://127.0.0.1:${port}${path}`,
    ]);
  }

  // Caddy owns its mode-0600 access log in the container. Stop it, then use a
  // root one-shot container to transfer only this generated test data volume
  // to the runner before reading; the Caddyfile and disabled volume are not mounted.
  run('docker', ['rm', '--force', containerName]);
  containerStarted = false;
  const runnerUid = typeof process.getuid === 'function' ? process.getuid() : null;
  const runnerGid = typeof process.getgid === 'function' ? process.getgid() : null;
  assert(runnerUid !== null && runnerGid !== null, 'Caddy telemetry integration requires POSIX runner IDs.');
  try {
    chownCaddyTestTemporaryVolumes({
      directory: temporaryDirectory,
      image,
      owner: `${runnerUid}:${runnerGid}`,
      volumes: ['data'],
      run,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not make the stopped test access log readable by the runner: ${message}`
      + `${readContainerFailureDiagnostics(containerName, dataDirectory)}`);
  }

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
  let records = [];
  try {
    records = logText.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    throw new Error(`The isolated access log was not valid JSON.${readContainerFailureDiagnostics(containerName, dataDirectory)}`);
  }
  assert(records.length >= 2,
    `Expected two isolated telemetry access log records.${readContainerFailureDiagnostics(containerName, dataDirectory)}`);
  assert((statSync(accessLogPath).mode & 0o777) === 0o600, 'Caddy access log file mode is not 0600.');

  const serialized = JSON.stringify(records);
  assert(!probeValues.some((value) => serialized.includes(value)), 'Caddy access log retained a probe path, IP, header, token, or body value.');

  const forbiddenKeys = new Set([
    'request', 'uri', 'remote_ip', 'remote_port', 'client_ip', 'headers', 'tls', 'body', 'body_base64',
    'resp_headers', 'user_id', 'size', 'bytes_read',
  ]);
  function containsForbiddenKey(value) {
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value).some(([key, child]) => forbiddenKeys.has(key) || containsForbiddenKey(child));
  }
  assert(!records.some(containsForbiddenKey), 'Caddy access log retained a private request field.');

  const labels = records.map((record) => ({
    route: CADDY_ROUTE_FAMILIES.includes(record.route_family) ? record.route_family : 'unrecognized',
    method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER'].includes(record.http_method)
      ? record.http_method
      : 'OTHER',
    traffic: ['external_hermes', 'automated', 'unclassified'].includes(record.traffic_class)
      ? record.traffic_class
      : 'unknown',
  }));
  const observedFixedLabels = [...new Map(labels.map((label) => [
    JSON.stringify(label), label,
  ])).values()];
  const firstRecord = records[0] ?? {};
  const observedRecordSchema = {
    keys: Object.keys(firstRecord).sort(),
    hasStatus: Object.hasOwn(firstRecord, 'status'),
    hasRouteFamily: Object.hasOwn(firstRecord, 'route_family'),
    hasHttpMethod: Object.hasOwn(firstRecord, 'http_method'),
    hasTrafficClass: Object.hasOwn(firstRecord, 'traffic_class'),
  };
  const observedLabelValueShapes = {
    route_family: safeFieldShape(firstRecord.route_family, CADDY_ROUTE_FAMILIES),
    http_method: safeFieldShape(
      firstRecord.http_method,
      ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER'],
    ),
    traffic_class: safeFieldShape(
      firstRecord.traffic_class,
      ['external_hermes', 'automated', 'unclassified'],
    ),
  };
  const expectedPageLabel = labels.some((label) => label.route === 'sealed_market_page'
    && label.method === 'GET' && label.traffic === 'automated');
  assert(expectedPageLabel,
    `The page request did not produce the expected static labels. `
    + `sealed-market route observed=${labels.some((label) => label.route === 'sealed_market_page')}; `
    + `automated class observed=${labels.some((label) => label.traffic === 'automated')}; `
    + `observed fixed labels=${JSON.stringify(observedFixedLabels)}; `
    + `first-record schema only=${JSON.stringify(observedRecordSchema)}; `
    + `label value shapes only=${JSON.stringify(observedLabelValueShapes)}`);
  assert(labels.some((label) => label.route === 'neon_auth_api'
    && label.method === 'POST' && label.traffic === 'external_hermes'), 'The Auth request did not produce the expected static allowlisted labels.');
  for (const route of ['home_page', 'public_profile_page', 'sitemap_index', 'sitemap_file']) {
    assert(labels.some((label) => label.route === route), `The public SSR route was not normalized to ${route}.`);
  }
  for (const route of [
    'account_api',
    'price_history_api',
    'collection_share_api',
    'showcase_api',
    'v1_sealed_api',
    'sealed_private_api',
    'sealed_product_api',
  ]) {
    assert(labels.some((label) => label.route === route), `The dynamic route was not normalized to ${route}.`);
  }

  console.log('Caddy 2.11.9 accepted disabled and active production configs and emitted only sanitized, allowlisted telemetry labels.');
} finally {
  if (containerStarted) {
    try { run('docker', ['rm', '--force', containerName]); } catch { /* Ensure temp cleanup even if Docker is unavailable. */ }
  }
  if (disabledContainerStarted) {
    try { run('docker', ['rm', '--force', disabledContainerName]); } catch { /* Ensure temp cleanup even if Docker is unavailable. */ }
  }
  cleanupCaddyTestTemporaryDirectory({
    directory: temporaryDirectory,
    image,
    owner: `${process.getuid()}:${process.getgid()}`,
    run,
  });
}
