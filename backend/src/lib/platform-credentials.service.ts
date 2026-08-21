import { Injectable } from '@nestjs/common';
import { AiPlatformConfigService } from '@/lib/ai-platform-config.service';
import { AiCredential } from '@/lib/llm-providers';

/**
 * Platform-owned LLM credentials. BYOK was removed: users never supply keys;
 * every AI call runs on a platform provider key. `getCredentials` returns the
 * configured providers in priority order (gateway failover order: the AI
 * gateway tries them in sequence and falls through on failure, subject to the
 * per-provider circuit breaker).
 *
 * This is a thin delegate over AiPlatformConfigService: keys, failover order
 * and model lists come from the admin-dashboard config stored in Postgres
 * when set, with env (`TOKENFREE_API_KEY`, `OPENROUTER_API_KEY`,
 * `OLLAMA_CLOUD_API_KEY`, `KIE_AI_API_KEY`, `AI_PROVIDER_PRIORITY`) as the
 * bootstrap fallback. In production, env bootstrap refuses to boot when no
 * platform key is set at all (see `buildEnv`).
 */
@Injectable()
export class PlatformCredentialsService {
  constructor(private readonly aiConfig: AiPlatformConfigService) {}

  /**
   * Ordered credentials for LLM calls: priority order, filtered to providers
   * with a configured platform key. Empty when no platform key is set.
   */
  getCredentials(): AiCredential[] {
    return this.aiConfig.getCredentials();
  }

  /** True when at least one platform provider key is configured. */
  hasAnyCredential(): boolean {
    return this.getCredentials().length > 0;
  }
}
