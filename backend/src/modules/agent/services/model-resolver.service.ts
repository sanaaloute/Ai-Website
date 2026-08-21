import { Injectable, Logger } from '@nestjs/common';
import { env } from '@/config/env';
import { ProviderId } from '@/lib/llm-providers';
import { AiPlatformConfigService } from '@/lib/ai-platform-config.service';

/**
 * Models approved for use in the AI-Website agent runtime (legacy TokenFree
 * gateway) come from AI_ALLOWED_MODELS (comma-separated); defaults below.
 * The effective allowlist is the union of this list and every provider's
 * effective models (admin overrides / registry — see AiPlatformConfigService).
 */
const DEFAULT_ALLOWED_MODELS = ['kimi-k2.5', 'qwen-max'];

type ModelRole = 'reasoning' | 'code' | 'review' | 'fast';

const VALID_ROLES: ReadonlySet<string> = new Set(['reasoning', 'code', 'review', 'fast']);

/**
 * Default node → role mapping. Cost-conscious defaults: nodes that do simple
 * classification/verification work (or no LLM work at all) resolve to the
 * cheap FAST model; heavyweight planning/writing stays on reasoning/code.
 * Override any entry via AGENT_NODE_ROLES (JSON object, e.g.
 * {"reviewer":"review","verification":"reasoning"}).
 */
const NODE_ROLE_MAP: Record<string, ModelRole> = {
  coordinator: 'reasoning',
  analyzer: 'reasoning',
  designer: 'reasoning',
  component_selector: 'reasoning',
  planner: 'reasoning',
  pre_flight_validator: 'reasoning',
  executor: 'code',
  reviewer: 'fast',
  verification: 'fast',
  file_state_tracker: 'fast',
  type_checker: 'fast',
  increment_retry: 'fast',
  visual_qa: 'review',
  functional_qa: 'review',
  a11y_reviewer: 'review',
  e2e_test_generator: 'code',
  security_reviewer: 'review',
  debugger: 'code',
  answer_generator: 'reasoning',
  database_initializer: 'code',
  chat: 'reasoning',
  analyze_edit_intent: 'reasoning',
  code_component: 'code',
  code_page: 'code',
  design_tokens: 'fast',
  spec_summarize: 'reasoning',
  spec_ui_ux_blueprint: 'reasoning',
  file_plan: 'reasoning',
  schema_evolution: 'reasoning',
};

@Injectable()
export class ModelResolverService {
  private readonly logger = new Logger(ModelResolverService.name);
  private readonly warned = new Set<string>();
  /** Parsed-once AGENT_NODE_ROLES overrides (null = not parsed yet). */
  private nodeRoleOverrides: Record<string, ModelRole> | null = null;

  constructor(private readonly aiConfig: AiPlatformConfigService) {}

  /**
   * Role for a node: AGENT_NODE_ROLES override first, then the default map,
   * then 'reasoning'. The JSON env var is parsed once per instance; entries
   * with an unknown role are ignored with a warning.
   */
  private roleFor(nodeType: string): ModelRole {
    if (!this.nodeRoleOverrides) {
      this.nodeRoleOverrides = {};
      const raw = process.env.AGENT_NODE_ROLES;
      if (raw) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [node, role] of Object.entries(parsed)) {
              if (VALID_ROLES.has(role)) {
                this.nodeRoleOverrides[node] = role as ModelRole;
              } else {
                this.logger.warn(
                  `AGENT_NODE_ROLES: ignoring invalid role "${String(role)}" for node "${node}" (valid: reasoning, code, review, fast)`,
                );
              }
            }
          } else {
            this.logger.warn('AGENT_NODE_ROLES must be a JSON object mapping node names to roles — ignoring it');
          }
        } catch (e) {
          this.logger.warn(
            `Could not parse AGENT_NODE_ROLES as JSON — ignoring it: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
    }
    return this.nodeRoleOverrides[nodeType] ?? NODE_ROLE_MAP[nodeType] ?? 'reasoning';
  }

  /**
   * Return the ordered list of models to try for a given node/agent role.
   * The first model is the role-specific preferred model; subsequent models are fallbacks.
   *
   * When `providerId` is given, the sequence is built from that provider's
   * effective models (admin override when set, else the registry default —
   * see AiPlatformConfigService): heavyweight roles prefer the most capable
   * model, "fast" roles prefer the lightest one.
   *
   * Role model lists come from the admin-managed config snapshot when the
   * role has a DB override; otherwise the env/default path applies
   * (AI_MODEL_<ROLE> primary, then AI_DEFAULT_MODEL, then AI_ALLOWED_MODELS).
   */
  resolveSequence(nodeType: string, providerId?: ProviderId): string[] {
    const role = this.roleFor(nodeType);

    if (providerId) {
      const models = this.aiConfig.getProviderModels(providerId);
      // Effective lists are biggest-first; fast roles want the lightest first.
      return role === 'fast' ? [...models].reverse() : models;
    }

    const e = env();
    const allowed = e.aiAllowedModels.length ? e.aiAllowedModels : DEFAULT_ALLOWED_MODELS;
    // The allowlist is the union of AI_ALLOWED_MODELS and every provider's
    // effective models: admin/registry-listed models are always legitimate.
    const allowedSet = new Set([...allowed, ...this.aiConfig.getAllProviderModels()]);

    // Effective role list from the config snapshot: DB override when the admin
    // set one, else the env-derived default sequence for the role.
    const sequence = this.dedupe(this.aiConfig.getRoleModels()[role]).filter((model) => {
      const ok = allowedSet.has(model);
      if (!ok) {
        // Fail LOUDLY: a silently dropped role/default model is a config bug
        // that used to be invisible.
        this.warnOnce(
          `Model "${model}" is configured but not in the allowed models (${allowed.join(', ')} + provider models) — skipping it.`,
        );
      }
      return ok;
    });

    if (sequence.length === 0) {
      this.warnOnce(
        `No usable models after filtering against the allowed models (${allowed.join(', ')} + provider models); falling back to "${allowed[0]}".`,
      );
      return allowed.slice(0, 1);
    }

    return sequence;
  }

  /**
   * Return only the primary model for a node/agent role.
   */
  resolve(nodeType: string, providerId?: ProviderId): string {
    return this.resolveSequence(nodeType, providerId)[0] ?? env().aiDefaultModel;
  }

  /**
   * Generation parameters for a node: temperature by role (env-tunable via
   * AI_TEMP_REASONING/_CODE/_REVIEW/_FAST), optional AI_MAX_TOKENS cap, and a
   * label so [llm-usage] log lines can be attributed per node.
   */
  generationParams(nodeType: string): { temperature: number; maxTokens?: number; label: string } {
    const role = this.roleFor(nodeType);
    const e = env();
    const temperature: Record<ModelRole, number> = {
      reasoning: e.aiTempReasoning,
      code: e.aiTempCode,
      review: e.aiTempReview,
      fast: e.aiTempFast,
    };
    return { temperature: temperature[role], maxTokens: e.aiMaxTokens, label: nodeType };
  }

  /**
   * Validate that a user-provided model is in the allowed set.
   * This is kept for defense-in-depth even though users cannot override models.
   */
  isAllowedModel(model?: string): boolean {
    const allowed = env().aiAllowedModels;
    return !!model && (allowed.length ? allowed : DEFAULT_ALLOWED_MODELS).includes(model);
  }

  private warnOnce(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    this.logger.warn(message);
  }

  private dedupe(models: string[]): string[] {
    return Array.from(new Set(models.filter(Boolean)));
  }
}
