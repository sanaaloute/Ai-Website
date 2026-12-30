jest.mock('@/lib/e2b.service', () => ({ E2BService: class E2BService {} }));

import { User } from '@/types';
import { E2BService } from '@/lib/e2b.service';
import { IdempotencyService } from '@/lib/idempotency.service';
import { PrismaService } from '@/lib/prisma.service';
import { StorageService } from '@/lib/storage.service';
import { EntitlementsService } from '@/modules/billing/entitlements.service';
import { ProjectController } from './project.controller';
import { ProjectService } from './project.service';
import { SupabaseService } from '@/lib/supabase.service';

describe('ProjectController', () => {
  let controller: ProjectController;
  const previousLocalPostgres = process.env.LOCAL_POSTGRES;
  const findMany = jest.fn();
  const supabaseFrom = jest.fn();

  beforeEach(() => {
    process.env.LOCAL_POSTGRES = 'true';
    findMany.mockReset();
    supabaseFrom.mockReset();

    controller = new ProjectController(
      {} as unknown as StorageService,
      { admin: { from: supabaseFrom } } as unknown as SupabaseService,
      {} as unknown as E2BService,
      {} as unknown as IdempotencyService,
      {} as unknown as ProjectService,
      {} as unknown as EntitlementsService,
      { projects: { findMany } } as unknown as PrismaService,
    );
  });

  afterEach(() => {
    if (previousLocalPostgres === undefined) {
      delete process.env.LOCAL_POSTGRES;
    } else {
      process.env.LOCAL_POSTGRES = previousLocalPostgres;
    }
  });

  it('lists local PostgreSQL projects without querying Supabase', async () => {
    const updatedAt = new Date('2026-01-02T03:04:05.000Z');
    findMany.mockResolvedValue([
      {
        id: 'project-id',
        name: 'Local project',
        updated_at: updatedAt,
        vercel_project_id: null,
        vercel_domain_url: null,
        vercel_deployed_at: null,
        github_repo_url: null,
      },
    ]);

    const user = {
      id: 'user-id',
      email: 'local@example.test',
      app_metadata: {},
      user_metadata: {},
      aud: 'authenticated',
      created_at: updatedAt.toISOString(),
    } as User;

    await expect(controller.listProjects(user)).resolves.toEqual({
      success: true,
      projects: [
        {
          projectId: 'project-id',
          projectName: 'Local project',
          updatedAt: updatedAt.getTime(),
          preview: null,
          vercelProjectId: null,
          vercelDomainUrl: null,
          vercelDeployedAt: null,
          githubRepoUrl: null,
        },
      ],
    });
    expect(findMany).toHaveBeenCalledWith({
      where: { user_id: 'user-id' },
      select: {
        id: true,
        name: true,
        updated_at: true,
        vercel_project_id: true,
        vercel_domain_url: true,
        vercel_deployed_at: true,
        github_repo_url: true,
      },
      orderBy: { updated_at: 'desc' },
    });
    expect(supabaseFrom).not.toHaveBeenCalled();
  });
});
