import { generateKeyPairSync } from 'node:crypto';
import { OpenhostDeployRunner, toOpenSshEd25519 } from './openhost.runner';
import { OpenhostService } from '@/lib/openhost.service';
import { GithubService } from '@/lib/github.service';
import { PrismaService } from '@/lib/prisma.service';
import { resetEnvCache } from '@/config/env';
import { DeployParams } from './deploy.types';

const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  E2B_API_KEY: 'e2b-key',
  REDIS_URL: 'redis://localhost:6379',
  OPENHOST_API_URL: 'http://openhost:8080',
  OPENHOST_API_TOKEN: 'test-token',
  DEPLOY_BASE_DOMAIN: 'sites.example.com',
};

const TARGET = { projectUuid: 'proj-1', environmentUuid: 'env-1', serverUuid: 'srv-1' };

function makeMocks() {
  type AppResult = { success: boolean; data?: { uuid: string }; error?: string };
  const openhost = {
    configured: true,
    ensureTarget: jest.fn(async () => ({ success: true, data: TARGET })),
    createPublicApp: jest.fn(async (_args?: any): Promise<AppResult> => ({ success: true, data: { uuid: 'app-1' } })),
    createPrivateKeyApp: jest.fn(async (_args?: any): Promise<AppResult> => ({ success: true, data: { uuid: 'app-2' } })),
    createPrivateKey: jest.fn(async (_name?: string, _key?: string): Promise<AppResult> => ({ success: true, data: { uuid: 'key-1' } })),
    setEnvs: jest.fn(async (_uuid?: string, _envs?: Record<string, string>) => ({ success: true })),
    updateDomains: jest.fn(async (_uuid?: string, _domains?: string) => ({ success: true })),
    deploy: jest.fn(async (_uuid?: string) => ({ success: true, data: { deploymentUuid: 'dep-1' } })),
    getApplication: jest.fn(async (_uuid?: string): Promise<{ success: boolean; data?: { uuid: string; status: string } }> => ({ success: true, data: { uuid: 'app-1', status: 'running' } })),
  };
  const github = {
    getProject: jest.fn(
      async (_token?: string, _url?: string): Promise<{ ok: boolean; project?: { visibility: string } }> => ({
        ok: true,
        project: { visibility: 'public' },
      }),
    ),
    parseRepoFullName: jest.fn((url: string) => url.replace('https://github.com/', '')),
    addDeployKey: jest.fn(
      async (_token?: string, _repo?: string, _key?: string, _title?: string): Promise<{ ok: boolean; error?: string }> => ({ ok: true }),
    ),
  };
  const prisma = {
    projects: {
      findUnique: jest.fn(async (_args?: any): Promise<{ openhost_app_uuid: string } | null> => null),
    },
  };
  return { openhost, github, prisma };
}

const PARAMS: DeployParams = {
  repoUrl: 'https://github.com/owner/repo',
  projectName: 'My Site',
  projectId: 'project-uuid-1',
  githubToken: 'gh-token',
  env: { DATABASE_URL: 'postgres://db' },
};

describe('OpenhostDeployRunner', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...savedEnv, ...BASE_ENV };
    resetEnvCache();
    jest.clearAllMocks();
  });

  afterAll(() => {
    process.env = savedEnv;
    resetEnvCache();
  });

  function runner(mocks = makeMocks()) {
    const r = new OpenhostDeployRunner(
      mocks.openhost as unknown as OpenhostService,
      mocks.github as unknown as GithubService,
      mocks.prisma as unknown as PrismaService,
    );
    return { runner: r, mocks };
  }

  it('fails with a clear message when the project has no GitHub repo', async () => {
    const { runner: r } = runner();
    const res = await r.deploy({ ...PARAMS, repoUrl: '' });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('Push your project to GitHub first');
  });

  it('creates a public app with slug-based domains and deploys it', async () => {
    const { runner: r, mocks } = runner();
    const res = await r.deploy(PARAMS);

    expect(res.ok).toBe(true);
    expect(res.appUuid).toBe('app-1');
    expect(res.deploymentUuid).toBe('dep-1');
    expect(res.domainUrl).toBe('https://my-site-projec.sites.example.com');
    expect(res.isUpdate).toBe(false);

    expect(mocks.openhost.createPublicApp).toHaveBeenCalledTimes(1);
    const appArgs = mocks.openhost.createPublicApp.mock.calls[0][0];
    expect(appArgs).toMatchObject({
      ...TARGET,
      name: 'my-site-projec',
      gitRepository: 'https://github.com/owner/repo',
      gitBranch: 'main',
      domains: 'https://my-site-projec.sites.example.com',
    });

    // Envs (including the injected DATABASE_URL) are set before the deploy.
    expect(mocks.openhost.setEnvs).toHaveBeenCalledWith(
      'app-1',
      expect.objectContaining({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://db',
        NEXT_PUBLIC_APP_URL: 'https://my-site-projec.sites.example.com',
      }),
    );
    expect(mocks.openhost.deploy).toHaveBeenCalledWith('app-1');
    const setEnvsOrder = mocks.openhost.setEnvs.mock.invocationCallOrder[0];
    const deployOrder = mocks.openhost.deploy.mock.invocationCallOrder[0];
    expect(setEnvsOrder).toBeLessThan(deployOrder);
  });

  it('appends the custom domain to the routed domains and prefers it as canonical URL', async () => {
    const { runner: r, mocks } = runner();
    const res = await r.deploy({ ...PARAMS, customDomain: 'www.example.com' });

    expect(res.ok).toBe(true);
    expect(res.domainUrl).toBe('https://www.example.com');
    const appArgs = mocks.openhost.createPublicApp.mock.calls[0][0];
    expect(appArgs.domains).toBe('https://my-site-projec.sites.example.com,https://www.example.com');
  });

  it('uses http for localhost base domains', async () => {
    process.env.DEPLOY_BASE_DOMAIN = 'localhost';
    resetEnvCache();
    const { runner: r, mocks } = runner();
    const res = await r.deploy(PARAMS);
    expect(res.ok).toBe(true);
    const appArgs = mocks.openhost.createPublicApp.mock.calls[0][0];
    expect(appArgs.domains).toBe('http://my-site-projec.localhost');
  });

  it('redeploys (update domains + envs + deploy) when openhost_app_uuid is persisted', async () => {
    const { runner: r, mocks } = runner();
    mocks.prisma.projects.findUnique.mockResolvedValueOnce({ openhost_app_uuid: 'app-9' });

    const res = await r.deploy(PARAMS);

    expect(res.ok).toBe(true);
    expect(res.isUpdate).toBe(true);
    expect(res.appUuid).toBe('app-9');
    expect(mocks.openhost.createPublicApp).not.toHaveBeenCalled();
    expect(mocks.openhost.createPrivateKeyApp).not.toHaveBeenCalled();
    expect(mocks.openhost.updateDomains).toHaveBeenCalledWith('app-9', 'https://my-site-projec.sites.example.com');
    expect(mocks.openhost.setEnvs).toHaveBeenCalledWith('app-9', expect.objectContaining({ DATABASE_URL: 'postgres://db' }));
    expect(mocks.openhost.deploy).toHaveBeenCalledWith('app-9');
  });

  it('falls back to a deploy key when the repository is private', async () => {
    const { runner: r, mocks } = runner();
    mocks.github.getProject.mockResolvedValueOnce({
      ok: true as const,
      project: { visibility: 'private' as const },
    });

    const res = await r.deploy(PARAMS);

    expect(res.ok).toBe(true);
    expect(res.appUuid).toBe('app-2');
    expect(mocks.openhost.createPublicApp).not.toHaveBeenCalled();
    expect(mocks.github.addDeployKey).toHaveBeenCalledTimes(1);
    const [token, fullName, publicKey] = mocks.github.addDeployKey.mock.calls[0];
    expect(token).toBe('gh-token');
    expect(fullName).toBe('owner/repo');
    expect(publicKey).toMatch(/^ssh-ed25519 AAAA/);
    expect(mocks.openhost.createPrivateKey).toHaveBeenCalledTimes(1);
    const appArgs = mocks.openhost.createPrivateKeyApp.mock.calls[0][0];
    expect(appArgs).toMatchObject({
      gitRepository: 'git@github.com:owner/repo.git',
      privateKeyUuid: 'key-1',
    });
  });

  it('falls back to the deploy-key flow when public app creation fails and a token exists', async () => {
    const { runner: r, mocks } = runner();
    mocks.openhost.createPublicApp.mockResolvedValueOnce({ success: false, error: 'clone failed: auth required' });

    const res = await r.deploy(PARAMS);

    expect(res.ok).toBe(true);
    expect(res.appUuid).toBe('app-2');
    expect(mocks.github.addDeployKey).toHaveBeenCalledTimes(1);
  });

  it('returns the creation error when public app creation fails and no token is available', async () => {
    const { runner: r, mocks } = runner();
    mocks.openhost.createPublicApp.mockResolvedValueOnce({ success: false, error: 'clone failed: auth required' });

    const res = await r.deploy({ ...PARAMS, githubToken: undefined });

    expect(res.ok).toBe(false);
    expect(res.error).toContain('clone failed');
    expect(mocks.github.addDeployKey).not.toHaveBeenCalled();
  });

  it('surfaces a clear error when the GitHub token cannot add deploy keys', async () => {
    const { runner: r, mocks } = runner();
    mocks.github.getProject.mockResolvedValueOnce({
      ok: true as const,
      project: { visibility: 'private' as const },
    });
    mocks.github.addDeployKey.mockResolvedValueOnce({
      ok: false,
      error: 'The connected GitHub account cannot add deploy keys to this repository (admin access required). Make the repository public and deploy again.',
    });

    const res = await r.deploy(PARAMS);

    expect(res.ok).toBe(false);
    expect(res.error).toContain('Make the repository public');
  });

  it('maps the OpenHost application status onto the shared status shape', async () => {
    const { runner: r, mocks } = runner();
    const res = await r.status('dep-1', 'app-1');
    expect(res).toEqual({
      success: true,
      app: { uuid: 'app-1', status: 'running' },
      latestDeployment: { uuid: 'dep-1', status: 'finished' },
    });

    mocks.openhost.getApplication.mockResolvedValueOnce({ success: true, data: { uuid: 'app-1', status: 'exited:1' } });
    const stopped = await r.status('dep-1', 'app-1');
    expect(stopped).toMatchObject({
      success: true,
      app: { uuid: 'app-1', status: 'stopped' },
      latestDeployment: { status: 'failed' },
    });
  });
});

describe('toOpenSshEd25519', () => {
  it('produces a parseable ssh-ed25519 public key line', () => {
    const { publicKey } = generateKeyPairSync('ed25519');
    const line = toOpenSshEd25519(publicKey);
    expect(line).toMatch(/^ssh-ed25519 [A-Za-z0-9+/=]+$/);
    const blob = Buffer.from(line.split(' ')[1], 'base64');
    // blob = uint32 len + 'ssh-ed25519' + uint32 len + 32-byte key
    expect(blob.readUInt32BE(0)).toBe(11);
    expect(blob.subarray(4, 15).toString()).toBe('ssh-ed25519');
    expect(blob.readUInt32BE(15)).toBe(32);
    expect(blob.length).toBe(4 + 11 + 4 + 32);
  });
});
