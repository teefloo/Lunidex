import { Pool } from 'pg';
import type { QueryResultRow } from 'pg';

const unsafeSqlBrand: unique symbol = Symbol('unsafe-sql');

export interface UnsafeSqlFragment {
  readonly [unsafeSqlBrand]: true;
  readonly text: string;
}

type SqlRows<Row extends QueryResultRow = QueryResultRow> = Row[];

export interface PostgresSqlQuery {
  <Row extends QueryResultRow = QueryResultRow>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<SqlRows<Row>>;
  query<Row extends QueryResultRow = QueryResultRow>(
    queryText: string,
    values?: readonly unknown[],
  ): Promise<SqlRows<Row>>;
  unsafe(rawSql: string): UnsafeSqlFragment;
}

export interface PostgresSql extends PostgresSqlQuery {
  transaction(
    callback: (transactionSql: PostgresSqlQuery) => readonly Promise<SqlRows>[],
    options?: PostgresTransactionOptions,
  ): Promise<SqlRows[]>;
}

export interface PostgresTransactionOptions {
  isolationLevel?: 'ReadUncommitted' | 'ReadCommitted' | 'RepeatableRead' | 'Serializable';
  readOnly?: boolean;
  deferrable?: boolean;
}

interface QueryResultLike {
  rows: QueryResultRow[];
}

interface QueryExecutor {
  query(queryText: string, values?: unknown[]): Promise<QueryResultLike>;
}

interface TransactionClient extends QueryExecutor {
  release(error?: boolean): void;
}

interface ConnectionPool extends QueryExecutor {
  connect(): Promise<TransactionClient>;
}

interface ParameterizedQuery {
  text: string;
  values: unknown[];
}

function isUnsafeSqlFragment(value: unknown): value is UnsafeSqlFragment {
  return typeof value === 'object'
    && value !== null
    && unsafeSqlBrand in value;
}

function parameterize(
  strings: TemplateStringsArray,
  interpolations: readonly unknown[],
): ParameterizedQuery {
  if (strings.length !== interpolations.length + 1) {
    throw new Error('Invalid SQL template.');
  }

  let text = strings[0] ?? '';
  const values: unknown[] = [];

  for (const [index, value] of interpolations.entries()) {
    if (isUnsafeSqlFragment(value)) {
      text += value.text;
    } else {
      values.push(value);
      text += `$${values.length}`;
    }
    text += strings[index + 1] ?? '';
  }

  return { text, values };
}

function createQueryFunction(execute: QueryExecutor['query']): PostgresSqlQuery {
  const sql = (async <Row extends QueryResultRow = QueryResultRow>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<SqlRows<Row>> => {
    const query = parameterize(strings, values);
    const result = await execute(query.text, query.values);
    return result.rows as SqlRows<Row>;
  }) as PostgresSqlQuery;

  sql.query = async <Row extends QueryResultRow = QueryResultRow>(
    queryText: string,
    values: readonly unknown[] = [],
  ): Promise<SqlRows<Row>> => {
    const result = await execute(queryText, [...values]);
    return result.rows as SqlRows<Row>;
  };

  sql.unsafe = (rawSql: string): UnsafeSqlFragment => ({
    [unsafeSqlBrand]: true,
    text: rawSql,
  });

  return sql;
}

/**
 * Creates the SQL tag used by the app from a PostgreSQL connection pool.
 * Callback transactions acquire one client and preserve query order on it.
 */
export function createPostgresSql(pool: ConnectionPool): PostgresSql {
  const sql = createQueryFunction(pool.query.bind(pool)) as PostgresSql;

  sql.transaction = async (callback, options): Promise<SqlRows[]> => {
    const client = await pool.connect();
    let queryChain: Promise<unknown> = Promise.resolve();
    let aborted = false;
    let firstError: unknown;
    const serializedQuery: QueryExecutor['query'] = (queryText, values) => {
      const next = queryChain.then(() => {
        if (aborted) {
          throw firstError;
        }
        return client.query(queryText, values);
      });
      queryChain = next.catch((error) => {
        if (!aborted) {
          aborted = true;
          firstError = error;
        }
      });
      return next;
    };
    const transactionSql = createQueryFunction(serializedQuery);

    const beginOptions = [
      options?.isolationLevel
        ? `ISOLATION LEVEL ${options.isolationLevel.replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase()}`
        : null,
      options?.readOnly ? 'READ ONLY' : null,
      options?.deferrable ? 'DEFERRABLE' : null,
    ].filter((option): option is string => option !== null);
    let discardClient = false;
    let transactionStarted = false;
    try {
      await client.query(`BEGIN${beginOptions.length > 0 ? ` ${beginOptions.join(' ')}` : ''}`);
      transactionStarted = true;
      const queries = callback(transactionSql);
      const results = await Promise.all(queries);
      await client.query('COMMIT');
      transactionStarted = false;
      return results;
    } catch (error) {
      await queryChain;
      if (transactionStarted) {
        try {
          await client.query('ROLLBACK');
        } catch {
          discardClient = true;
        }
      } else {
        discardClient = true;
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  };

  return sql;
}

function poolSize(value: string | undefined): number {
  if (!value) return 10;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 30 ? parsed : 10;
}

const connectionString = process.env.DATABASE_URL?.trim() || null;

export const isPostgresConfigured = Boolean(connectionString);

declare global {
  var __lunidexPostgresPool: Pool | undefined;
  var __lunidexPostgresSql: PostgresSql | undefined;
}

/** Returns the shared PostgreSQL pool, or null when no database URL is set. */
export function getPostgresPool(): Pool | null {
  if (!connectionString) return null;
  if (globalThis.__lunidexPostgresPool) return globalThis.__lunidexPostgresPool;

  const pool = new Pool({
    connectionString,
    max: poolSize(process.env.DATABASE_POOL_MAX),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    allowExitOnIdle: false,
  });
  pool.on('error', () => {
    console.error('Unexpected idle PostgreSQL client error.');
  });
  globalThis.__lunidexPostgresPool = pool;
  return pool;
}

/** Returns the shared PostgreSQL SQL tag, or null when no database URL is set. */
export function getPostgresClient(): PostgresSql | null {
  if (!connectionString) return null;
  if (globalThis.__lunidexPostgresSql) return globalThis.__lunidexPostgresSql;

  const pool = getPostgresPool();
  if (!pool) return null;
  globalThis.__lunidexPostgresSql = createPostgresSql(pool as unknown as ConnectionPool);
  return globalThis.__lunidexPostgresSql;
}
