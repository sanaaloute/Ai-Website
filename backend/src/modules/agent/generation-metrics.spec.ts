import { AiGatewayService } from '@/lib/ai-gateway.service';
import { AgentProcessor } from './agent.processor';

jest.mock('@/lib/e2b.service', () => ({
  E2BService: class MockE2BService {},
}));

/**
 * Contract between AiGatewayService.accumulateUsage (writer) and
 * AgentProcessor.flushGenerationMetrics (reader): token totals plus one
 * `model:<provider>/<model>` counter field per LLM call in the same Redis
 * hash. If either side drifts, `project_generations.models_used` goes null
 * again (see 2026-08: field was written by nobody).
 */

function fakePipeline() {
  const pipe = {
    hincrby: jest.fn().mockReturnThis(),
    expire: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue([]),
  };
  return pipe;
}

function fakeRedis(overrides: Record<string, unknown> = {}) {
  const client = {
    pipeline: jest.fn(),
    hgetall: jest.fn().mockResolvedValue({}),
    del: jest.fn().mockResolvedValue(1),
    ...overrides,
  };
  return { getClient: () => client, client };
}

describe('generation metrics: model usage accounting', () => {
  describe('AiGatewayService.accumulateUsage (writer)', () => {
    it('increments token totals and the per-model counter in one pipeline', async () => {
      const redis = fakeRedis();
      const pipe = fakePipeline();
      redis.client.pipeline.mockReturnValue(pipe);
      const svc = new AiGatewayService(redis as never, {} as never, {} as never);

      await (svc as never as { accumulateUsage: (k: string, u: object, tag?: string) => Promise<void> })
        .accumulateUsage('thread-1', { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, 'tokenfree/kimi-k2.5');

      expect(pipe.hincrby).toHaveBeenCalledWith('llm:usage:thread-1', 'prompt', 10);
      expect(pipe.hincrby).toHaveBeenCalledWith('llm:usage:thread-1', 'completion', 5);
      expect(pipe.hincrby).toHaveBeenCalledWith('llm:usage:thread-1', 'total', 15);
      expect(pipe.hincrby).toHaveBeenCalledWith('llm:usage:thread-1', 'model:tokenfree/kimi-k2.5', 1);
      expect(pipe.exec).toHaveBeenCalled();
    });

    it('skips the model field when no tag is given', async () => {
      const redis = fakeRedis();
      const pipe = fakePipeline();
      redis.client.pipeline.mockReturnValue(pipe);
      const svc = new AiGatewayService(redis as never, {} as never, {} as never);

      await (svc as never as { accumulateUsage: (k: string, u: object) => Promise<void> })
        .accumulateUsage('thread-1', { total_tokens: 3 });

      expect(pipe.hincrby).toHaveBeenCalledTimes(1);
    });
  });

  describe('AgentProcessor.flushGenerationMetrics (reader)', () => {
    function makeProcessor(hash: Record<string, string>) {
      const redis = fakeRedis();
      redis.client.hgetall.mockResolvedValue(hash);
      const prisma = {
        project_generations: {
          findFirst: jest.fn().mockResolvedValue({ id: 'gen-1' }),
          update: jest.fn().mockResolvedValue({}),
        },
      };
      const processor = new AgentProcessor({} as never, {} as never, {} as never, prisma as never, redis as never);
      return { processor, prisma, redis };
    }

    it('flushes token totals and models_used (most-used first) onto the generation row', async () => {
      const { processor, prisma, redis } = makeProcessor({
        prompt: '100',
        completion: '50',
        total: '150',
        'model:tokenfree/qwen-max': '1',
        'model:tokenfree/kimi-k2.5': '3',
      });

      await (processor as never as { flushGenerationMetrics: (t: string, o?: object) => Promise<void> })
        .flushGenerationMetrics('thread-1', { status: 'completed' });

      expect(prisma.project_generations.update).toHaveBeenCalledWith({
        where: { id: 'gen-1' },
        data: expect.objectContaining({
          prompt_tokens: 100,
          completion_tokens: 50,
          total_tokens: 150,
          status: 'completed',
          models_used: ['tokenfree/kimi-k2.5', 'tokenfree/qwen-max'],
        }),
      });
      expect(redis.client.del).toHaveBeenCalledWith('llm:usage:thread-1');
    });

    it('leaves models_used unset when no model fields were recorded', async () => {
      const { processor, prisma } = makeProcessor({ prompt: '10', completion: '5', total: '15' });

      await (processor as never as { flushGenerationMetrics: (t: string, o?: object) => Promise<void> })
        .flushGenerationMetrics('thread-1', { status: 'completed' });

      const data = prisma.project_generations.update.mock.calls[0][0].data as Record<string, unknown>;
      expect(data.total_tokens).toBe(15);
      expect('models_used' in data).toBe(false);
    });

    it('no-ops when nothing was recorded and no outcome is given', async () => {
      const { processor, prisma } = makeProcessor({});

      await (processor as never as { flushGenerationMetrics: (t: string) => Promise<void> })
        .flushGenerationMetrics('thread-1');

      expect(prisma.project_generations.findFirst).not.toHaveBeenCalled();
      expect(prisma.project_generations.update).not.toHaveBeenCalled();
    });
  });
});
