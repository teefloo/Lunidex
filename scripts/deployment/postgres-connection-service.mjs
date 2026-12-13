import { chmod, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SERVICE_NAME = 'lunidex_backup';
const MAX_CONNECTION_STRING_LENGTH = 16_384;
const SUPPORTED_PARAMETERS = new Set([
  'application_name',
  'channel_binding',
  'client_encoding',
  'connect_timeout',
  'fallback_application_name',
  'gssencmode',
  'host',
  'hostaddr',
  'keepalives',
  'keepalives_count',
  'keepalives_idle',
  'keepalives_interval',
  'krbsrvname',
  'load_balance_hosts',
  'options',
  'port',
  'requirepeer',
  'sslcert',
  'sslcompression',
  'sslcrl',
  'sslcrldir',
  'sslkey',
  'sslmode',
  'sslpassword',
  'sslrootcert',
  'ssl_min_protocol_version',
  'ssl_max_protocol_version',
  'target_session_attrs',
  'tcp_user_timeout',
  'user',
]);

function rejectControlCharacters(value, label) {
  if (/[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error(`PostgreSQL ${label} contains an unsupported control character.`);
  }
  return value;
}

function serviceValue(value) {
  return rejectControlCharacters(value, 'connection parameter');
}

function escapePasswordField(value) {
  return rejectControlCharacters(value, 'password')
    .replaceAll('\\', '\\\\')
    .replaceAll(':', '\\:');
}

function decodeUserInfo(value, label) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error(`PostgreSQL ${label} is not valid URL encoding.`);
  }
}

export function parsePostgresConnectionString(connectionString) {
  if (connectionString.length > MAX_CONNECTION_STRING_LENGTH) {
    throw new Error('PostgreSQL connection string is too long.');
  }

  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URI.');
  }

  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must use the postgres or postgresql scheme.');
  }

  const query = new Map();
  for (const [rawKey, value] of url.searchParams) {
    const key = rawKey.toLowerCase();
    if (query.has(key)) throw new Error(`PostgreSQL connection parameter ${key} is duplicated.`);
    if (!SUPPORTED_PARAMETERS.has(key) && key !== 'password' && key !== 'dbname') {
      throw new Error(`PostgreSQL connection parameter ${key} is unsupported.`);
    }
    query.set(key, value);
  }

  const hostFromUrl = url.hostname.startsWith('[') && url.hostname.endsWith(']')
    ? url.hostname.slice(1, -1)
    : url.hostname;
  const host = query.get('host') ?? hostFromUrl;
  const port = query.get('port') ?? url.port;
  const user = query.get('user') ?? decodeUserInfo(url.username, 'username');
  const password = query.get('password') ?? decodeUserInfo(url.password, 'password');
  const pathDatabase = url.pathname.length > 1 ? decodeUserInfo(url.pathname.slice(1), 'database name') : '';
  const database = query.get('dbname') ?? pathDatabase;

  rejectControlCharacters(password, 'password');
  if (!database) throw new Error('DATABASE_URL must name a PostgreSQL database.');
  if (!user) throw new Error('DATABASE_URL must name a PostgreSQL user.');
  if (host.includes(',')) throw new Error('DATABASE_URL must name exactly one PostgreSQL host.');
  if (port && (!/^\d{1,5}$/u.test(port) || Number(port) < 1 || Number(port) > 65_535)) {
    throw new Error('DATABASE_URL contains an invalid PostgreSQL port.');
  }

  for (const [value, label] of [[host, 'host'], [user, 'username'], [database, 'database name']]) {
    rejectControlCharacters(value, label);
    if (value.includes('*')) throw new Error(`PostgreSQL ${label} cannot contain a wildcard.`);
  }

  const parameters = new Map([
    ['host', host],
    ['port', port],
    ['dbname', database],
    ['user', user],
  ]);

  for (const [key, value] of query) {
    if (['password', 'host', 'port', 'dbname', 'user'].includes(key)) continue;
    parameters.set(key, rejectControlCharacters(value, `parameter ${key}`));
  }

  return { host, port: port || '5432', database, user, password, parameters };
}

export async function writePostgresServiceFiles(connectionString, directory) {
  const parsed = parsePostgresConnectionString(connectionString);
  const serviceFile = join(directory, 'pg_service.conf');
  const passwordFile = join(directory, 'pgpass');
  const serviceLines = [`[${SERVICE_NAME}]`];

  for (const [key, value] of parsed.parameters) {
    if (value) serviceLines.push(`${key}=${serviceValue(value)}`);
  }

  const passHost = parsed.host || 'localhost';
  const passFields = [passHost, parsed.port, parsed.database, parsed.user, parsed.password]
    .map(escapePasswordField);

  try {
    await writeFile(serviceFile, `${serviceLines.join('\n')}\n`, { flag: 'wx', mode: 0o600 });
    await chmod(serviceFile, 0o600);
    await writeFile(passwordFile, `${passFields.join(':')}\n`, { flag: 'wx', mode: 0o600 });
    await chmod(passwordFile, 0o600);
  } catch {
    await Promise.all([
      rm(serviceFile, { force: true }),
      rm(passwordFile, { force: true }),
    ]);
    throw new Error('Could not create protected temporary PostgreSQL connection files.');
  }

  return { serviceFile, passwordFile, serviceName: SERVICE_NAME };
}

async function readStdin() {
  let value = '';
  for await (const chunk of process.stdin) {
    value += chunk;
    if (value.length > MAX_CONNECTION_STRING_LENGTH) {
      throw new Error('PostgreSQL connection string is too long.');
    }
  }
  return value;
}

async function main() {
  const directory = process.argv[2];
  if (!directory) throw new Error('A temporary output directory is required.');
  await writePostgresServiceFiles(await readStdin(), directory);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'PostgreSQL connection setup failed.');
    process.exitCode = 1;
  });
}
