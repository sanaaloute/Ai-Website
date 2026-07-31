import { randomBytes } from 'crypto';

/**
 * Shared helpers for per-project managed Postgres provisioning. Pure functions
 * (no DI) so both the database module and the deploy layer can use them.
 *
 * Identifiers (schema/role names) can never be parameterized in SQL, so every
 * name is derived deterministically from the project id, validated against
 * PROJECT_DB_NAME_PATTERN, and double-quoted before it touches raw SQL.
 */

/** Postgres-safe identifier shape: lowercase, starts with a letter, <= 31 chars. */
export const PROJECT_DB_NAME_PATTERN = /^[a-z][a-z0-9_]{0,30}$/;

const NAME_PREFIX = 'proj_';
// 31 chars total = 1 leading letter + 30 more, per PROJECT_DB_NAME_PATTERN.
const NAME_MAX_LENGTH = 31;

/**
 * Deterministic schema/role name for a project. Project ids are UUIDs, so the
 * suffix is hex + underscores; the `proj_` prefix guarantees a leading letter.
 */
export function projectDbName(projectId: string): string {
  const suffix = projectId.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const name = `${NAME_PREFIX}${suffix}`.slice(0, NAME_MAX_LENGTH);
  if (!PROJECT_DB_NAME_PATTERN.test(name)) {
    throw new Error(`Could not derive a valid database name for project ${projectId}`);
  }
  return name;
}

/** Quote an identifier for raw SQL. Refuses anything outside the allow-list. */
export function quoteIdent(name: string): string {
  if (!PROJECT_DB_NAME_PATTERN.test(name)) {
    throw new Error(`Invalid database identifier: ${name}`);
  }
  return `"${name}"`;
}

/**
 * Role password. Hex-only so it is safe to embed as a SQL string literal
 * (DDL cannot bind parameters) and needs no URL encoding.
 */
export function generateRolePassword(): string {
  return randomBytes(24).toString('hex');
}

/**
 * Build the per-project connection string from the platform DATABASE_URL,
 * swapping in the project role's credentials and pinning the schema.
 */
export function buildProjectDatabaseUrl(
  platformDatabaseUrl: string,
  roleName: string,
  password: string,
  schemaName: string,
): string {
  const url = new URL(platformDatabaseUrl);
  url.username = roleName;
  url.password = password;
  url.search = '';
  url.searchParams.set('schema', schemaName);
  return url.toString();
}
