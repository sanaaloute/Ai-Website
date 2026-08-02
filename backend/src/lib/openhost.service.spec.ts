import { OpenhostService } from './openhost.service';
import { resetEnvCache } from '@/config/env';

const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  E2B_API_KEY: 'e2b-key',
  REDIS_URL: 'redis://localhost:6379',
  OPENHOST_API_URL: 'http://openhost:8080',
  OPENHOST_API_TOKEN: 'test-token',
};

function jsonResponse(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as unknown as Response;
}

function lastCall(fetchMock: jest.Mock): { url: string; init: RequestInit; body: Record<string, unknown> } {
  const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1] as [string, RequestInit];
  return { url, init, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} };
}

describe('OpenhostService', () => {
  const savedEnv = { ...process.env };
  const savedFetch = global.fetch;
  let fetchMock: jest.Mock;
  let svc: OpenhostService;

  beforeEach(() => {
    process.env = { ...savedEnv, ...BASE_ENV };
    resetEnvCache();
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    svc = new OpenhostService();
  });

  afterAll(() => {
    process.env = savedEnv;
    global.fetch = savedFetch;
    resetEnvCache();
  });

  it('is configured only when OPENHOST_API_TOKEN is set', () => {
    expect(svc.configured).toBe(true);
    delete process.env.OPENHOST_API_TOKEN;
    resetEnvCache();
    expect(new OpenhostService().configured).toBe(false);
  });

  it('returns a clean error when unconfigured instead of calling fetch', async () => {
    delete process.env.OPENHOST_API_TOKEN;
    resetEnvCache();
    const unconfigured = new OpenhostService();
    const res = await unconfigured.listServers();
    expect(res.success).toBe(false);
    expect(res.error).toContain('OPENHOST_API_TOKEN');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ensureProject finds an existing project by name without creating one', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, [{ uuid: 'proj-1', name: 'ai-website-sites' }]));

    const res = await svc.ensureProject();

    expect(res).toEqual({ success: true, data: { uuid: 'proj-1' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init } = lastCall(fetchMock);
    expect(url).toBe('http://openhost:8080/api/v1/projects');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-token');
  });

  it('ensureProject creates the project when missing and caches the uuid', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, [])) // GET /projects
      .mockResolvedValueOnce(jsonResponse(201, { uuid: 'proj-2' })); // POST /projects

    const first = await svc.ensureProject();
    expect(first).toEqual({ success: true, data: { uuid: 'proj-2' } });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const create = lastCall(fetchMock);
    expect(create.url).toBe('http://openhost:8080/api/v1/projects');
    expect(create.init.method).toBe('POST');
    expect(create.body.name).toBe('ai-website-sites');

    // Second call is served from the in-memory cache — no further requests.
    const second = await svc.ensureProject();
    expect(second).toEqual({ success: true, data: { uuid: 'proj-2' } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ensureEnvironment finds-or-creates the production environment', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, [{ uuid: 'env-1', name: 'staging' }]))
      .mockResolvedValueOnce(jsonResponse(201, { uuid: 'env-2' }));

    const res = await svc.ensureEnvironment('proj-1');

    expect(res).toEqual({ success: true, data: { uuid: 'env-2' } });
    const create = lastCall(fetchMock);
    expect(create.url).toBe('http://openhost:8080/api/v1/projects/proj-1/environments');
    expect(create.body).toEqual({ name: 'production' });
  });

  it('createPublicApp posts the expected payload (nixpacks, port 3000, no instant deploy)', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(201, { uuid: 'app-1' }));

    const res = await svc.createPublicApp({
      projectUuid: 'proj-1',
      serverUuid: 'srv-1',
      environmentUuid: 'env-1',
      name: 'my-site',
      gitRepository: 'https://github.com/owner/repo',
      domains: 'https://my-site.sites.example.com',
    });

    expect(res).toEqual({ success: true, data: { uuid: 'app-1' } });
    const { url, init, body } = lastCall(fetchMock);
    expect(url).toBe('http://openhost:8080/api/v1/applications/public');
    expect(init.method).toBe('POST');
    expect(body).toMatchObject({
      project_uuid: 'proj-1',
      server_uuid: 'srv-1',
      environment_uuid: 'env-1',
      name: 'my-site',
      git_repository: 'https://github.com/owner/repo',
      git_branch: 'main',
      build_pack: 'nixpacks',
      ports_exposes: '3000',
      domains: 'https://my-site.sites.example.com',
      instant_deploy: false,
    });
  });

  it('createPrivateKeyApp adds private_key_uuid and uses the deploy-key endpoint', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(201, { uuid: 'app-2' }));

    const res = await svc.createPrivateKeyApp({
      projectUuid: 'proj-1',
      serverUuid: 'srv-1',
      environmentUuid: 'env-1',
      name: 'my-site',
      gitRepository: 'git@github.com:owner/repo.git',
      privateKeyUuid: 'key-1',
    });

    expect(res).toEqual({ success: true, data: { uuid: 'app-2' } });
    const { url, body } = lastCall(fetchMock);
    expect(url).toBe('http://openhost:8080/api/v1/applications/private-deploy-key');
    expect(body.private_key_uuid).toBe('key-1');
    expect(body.git_repository).toBe('git@github.com:owner/repo.git');
  });

  it('setEnvs maps the record onto the envs/bulk payload', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { message: 'ok' }));

    const res = await svc.setEnvs('app-1', { DATABASE_URL: 'postgres://x', NODE_ENV: 'production' });

    expect(res.success).toBe(true);
    const { url, init, body } = lastCall(fetchMock);
    expect(url).toBe('http://openhost:8080/api/v1/applications/app-1/envs/bulk');
    expect(init.method).toBe('PATCH');
    expect(body.data).toEqual([
      { key: 'DATABASE_URL', value: 'postgres://x', is_runtime: true, is_buildtime: false },
      { key: 'NODE_ENV', value: 'production', is_runtime: true, is_buildtime: false },
    ]);
  });

  it('deploy triggers the generic /deploy endpoint and extracts the deployment uuid', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { deployments: [{ resource_uuid: 'app-1', deployment_uuid: 'dep-1' }] }),
    );

    const res = await svc.deploy('app-1');

    expect(res).toEqual({ success: true, data: { deploymentUuid: 'dep-1' } });
    const { url, init, body } = lastCall(fetchMock);
    expect(url).toBe('http://openhost:8080/api/v1/deploy');
    expect(init.method).toBe('POST');
    expect(body).toEqual({ uuid: 'app-1' });
  });

  it('maps 401 to a clean error object', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { message: 'Unauthenticated.' }));

    const res = await svc.listServers();

    expect(res.success).toBe(false);
    expect(res.error).toContain('401');
    expect(res.error).toContain('Unauthenticated.');
  });

  it('maps 422 validation errors to a clean error object', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(422, { message: 'The name field is required.' }));

    const res = await svc.ensureProject('broken');

    expect(res.success).toBe(false);
    expect(res.error).toContain('422');
    expect(res.error).toContain('The name field is required.');
  });

  it('maps network failures to a clean error object', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    const res = await svc.listServers();

    expect(res).toEqual({ success: false, error: 'connect ECONNREFUSED' });
  });
});
