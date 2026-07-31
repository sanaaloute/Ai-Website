import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/lib/prisma.service';
import { EncryptionService } from '@/lib/encryption.service';
import {
  buildProjectDatabaseUrl,
  generateRolePassword,
  projectDbName,
  quoteIdent,
} from './database.utils';

export interface ProvisionedDatabase {
  schemaName: string;
  roleName: string;
  status: string;
  createdAt: Date;
  /** Only present right after (re)provisioning — never exposed by GET. */
  connectionString?: string;
}

/**
 * Managed per-project Postgres provisioning on the platform database.
 *
 * Each project gets a dedicated SCHEMA and a dedicated non-superuser ROLE
 * (both named `proj_<sanitized project id>`) with privileges confined to that
 * schema. The role password is random hex, stored AES-256-GCM-encrypted via
 * EncryptionService, and only decrypted when building a connection string
 * (provision response / deploy-time env injection).
 */
@Injectable()
export class DatabaseService {
  private readonly logger = new Logger(DatabaseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}

  /** Verify the project exists and belongs to the user. */
  async assertProjectOwnership(userId: string, projectId: string): Promise<boolean> {
    const project = await this.prisma.projects.findFirst({
      where: { id: projectId, user_id: userId },
      select: { id: true },
    });
    return !!project;
  }

  /** Provision (or return the existing) database for a project. Idempotent. */
  async provision(projectId: string): Promise<ProvisionedDatabase> {
    const existing = await this.prisma.project_databases.findUnique({
      where: { project_id: projectId },
    });
    if (existing && existing.status === 'active') {
      return this.toProvisioned(existing, true);
    }

    const name = projectDbName(projectId);
    const ident = quoteIdent(name);
    const password = generateRolePassword();

    // Track what we actually created so a failure never drops a pre-existing
    // role/schema that happens to share the deterministic name.
    let roleCreated = false;
    let schemaCreated = false;
    try {
      // Non-superuser login role with no cluster-level privileges.
      await this.prisma.$executeRawUnsafe(
        `CREATE ROLE ${ident} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`,
      );
      roleCreated = true;
      // Schema owned by the role → the role has ALL on everything it creates there.
      await this.prisma.$executeRawUnsafe(`CREATE SCHEMA ${ident} AUTHORIZATION ${ident}`);
      schemaCreated = true;
      // Cut the role off from the default public schema (USAGE/CREATE come from PUBLIC).
      await this.prisma.$executeRawUnsafe(`REVOKE ALL ON SCHEMA public FROM ${ident}`);
      // Make the project schema the default for connections as this role.
      await this.prisma.$executeRawUnsafe(`ALTER ROLE ${ident} SET search_path = ${ident}`);
    } catch (err) {
      this.logger.error(
        `Provisioning failed for project ${projectId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.cleanupPartial(ident, schemaCreated, roleCreated);
      throw err;
    }

    const record = await this.prisma.project_databases.create({
      data: {
        project_id: projectId,
        schema_name: name,
        role_name: name,
        password_encrypted: this.encryption.encrypt(password),
        status: 'active',
      },
    });
    return this.toProvisioned(record, true);
  }

  /** Status without credentials. */
  async getStatus(projectId: string): Promise<ProvisionedDatabase | null> {
    const record = await this.prisma.project_databases.findUnique({
      where: { project_id: projectId },
    });
    return record ? this.toProvisioned(record, false) : null;
  }

  /** Drop the schema (CASCADE) and role, then delete the tracking row. */
  async deprovision(projectId: string): Promise<boolean> {
    const record = await this.prisma.project_databases.findUnique({
      where: { project_id: projectId },
    });
    if (!record) return false;

    const ident = quoteIdent(record.schema_name);
    // DROP OWNED cleans up anything the role still owns outside its schema
    // (should be nothing, but keeps DROP ROLE from failing on dependencies).
    await this.prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${ident} CASCADE`);
    await this.prisma.$executeRawUnsafe(`DROP OWNED BY ${ident} CASCADE`);
    await this.prisma.$executeRawUnsafe(`DROP ROLE IF EXISTS ${ident}`);
    await this.prisma.project_databases.delete({ where: { project_id: projectId } });
    return true;
  }

  /**
   * Connection string for deploy-time env injection, or null when the project
   * has no active provisioned database. Never throws — a deploy must not fail
   * just because the DB lookup did.
   */
  async getDeployConnectionString(projectId: string): Promise<string | null> {
    try {
      const record = await this.prisma.project_databases.findUnique({
        where: { project_id: projectId },
      });
      if (!record || record.status !== 'active') return null;
      const password = this.encryption.decrypt(record.password_encrypted);
      const platformUrl = process.env.DATABASE_URL;
      if (!password || !platformUrl) return null;
      return buildProjectDatabaseUrl(platformUrl, record.role_name, password, record.schema_name);
    } catch (err) {
      this.logger.warn(
        `getDeployConnectionString(${projectId}) failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  private toProvisioned(
    record: {
      schema_name: string;
      role_name: string;
      status: string;
      created_at: Date;
      password_encrypted: string;
    },
    includeConnectionString: boolean,
  ): ProvisionedDatabase {
    const result: ProvisionedDatabase = {
      schemaName: record.schema_name,
      roleName: record.role_name,
      status: record.status,
      createdAt: record.created_at,
    };
    if (includeConnectionString) {
      const password = this.encryption.decrypt(record.password_encrypted);
      const platformUrl = process.env.DATABASE_URL;
      if (!password || !platformUrl) {
        throw new Error('Stored database credentials could not be decrypted');
      }
      result.connectionString = buildProjectDatabaseUrl(
        platformUrl,
        record.role_name,
        password,
        record.schema_name,
      );
    }
    return result;
  }

  /** Best-effort rollback of a failed provision; only drops what we created. */
  private async cleanupPartial(ident: string, schemaCreated: boolean, roleCreated: boolean): Promise<void> {
    const statements: string[] = [];
    if (schemaCreated) statements.push(`DROP SCHEMA IF EXISTS ${ident} CASCADE`);
    if (roleCreated) statements.push(`DROP ROLE IF EXISTS ${ident}`);
    for (const statement of statements) {
      try {
        await this.prisma.$executeRawUnsafe(statement);
      } catch (err) {
        this.logger.warn(
          `Cleanup statement failed (${statement}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
}
