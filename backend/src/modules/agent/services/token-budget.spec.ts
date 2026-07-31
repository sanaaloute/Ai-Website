import { resetEnvCache } from '@/config/env';

const mockHgetall = jest.fn();

// token-budget.ts keeps its own lazily-constructed ioredis client (module-level
// singleton, not RedisService), so the driver itself is mocked.
jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ hgetall: mockHgetall })),
}));

import { agentTokenBudget, getAccumulatedUsage } from './token-budget';

const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  E2B_API_KEY: 'e2b-key',
  REDIS_URL: 'redis://localhost:6379',
};

describe('token-budget', () => {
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

  describe('getAccumulatedUsage', () => {
    it('parses accumulated prompt/completion/total from the usage hash', async () => {
      mockHgetall.mockResolvedValue({ prompt: '1500000', completion: '600000', total: '2100000' });

      const usage = await getAccumulatedUsage('thread-1');

      expect(mockHgetall).toHaveBeenCalledWith('llm:usage:thread-1');
      expect(usage).toEqual({ prompt: 1500000, completion: 600000, total: 2100000 });
    });

    it('derives total from prompt + completion when the total field is missing', async () => {
      mockHgetall.mockResolvedValue({ prompt: '100', completion: '50' });

      await expect(getAccumulatedUsage('thread-2')).resolves.toEqual({
        prompt: 100,
        completion: 50,
        total: 150,
      });
    });

    it('returns null when no usage has been recorded (missing/empty hash)', async () => {
      mockHgetall.mockResolvedValue({});
      await expect(getAccumulatedUsage('thread-3')).resolves.toBeNull();

      mockHgetall.mockResolvedValue(null);
      await expect(getAccumulatedUsage('thread-3')).resolves.toBeNull();
    });

    it('returns null instead of throwing when Redis errors', async () => {
      mockHgetall.mockRejectedValue(new Error('redis down'));
      await expect(getAccumulatedUsage('thread-4')).resolves.toBeNull();
    });
  });

  describe('agentTokenBudget', () => {
    it('defaults to 2,000,000 when AGENT_TOKEN_BUDGET is unset', () => {
      delete process.env.AGENT_TOKEN_BUDGET;
      expect(agentTokenBudget()).toBe(2_000_000);
    });

    it('parses a valid AGENT_TOKEN_BUDGET override', () => {
      process.env.AGENT_TOKEN_BUDGET = '750000';
      expect(agentTokenBudget()).toBe(750_000);
    });

    it('falls back to the default for a non-numeric value', () => {
      process.env.AGENT_TOKEN_BUDGET = 'lots';
      expect(agentTokenBudget()).toBe(2_000_000);
    });
  });
});
