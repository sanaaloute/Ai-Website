import { AgentState } from '../state';
import { GraphDependencies } from '../graph';
import { promptToString, buildPromptContent } from '@/types';
import { buildPlanningToolSet, runToolLoop, ToolLoopMessage } from '../tools';
import { parseStructuredOutput, attemptJsonRepair } from '../services/structured-output.service';

// Compact output contract appended to the loaded prompt so the model sees the
// exact expected shape last, right before responding.
const OUTPUT_CONTRACT = `

Your FINAL message must be ONLY a JSON object of this exact shape — no markdown fences, no commentary, no tool calls after it:
{"summary":"...","steps":["Step 1: [Action] in [file path]"],"design":"...","newFiles":[]}`;

// Terse data-layer note for the planning context when the project has a
// provisioned managed Postgres database (deliberately ≤60 tokens).
const MANAGED_DB_NOTE =
  'Managed Postgres is provisioned for this project: DATABASE_URL is set in .env. Use it (Prisma or a postgres client) for persistence instead of PocketBase/local storage; define the schema via SQL migrations or a Prisma schema in db/.';

export async function plannerNode(state: AgentState, deps: GraphDependencies): Promise<Partial<AgentState>> {
  const prompt = state.prompt;
  const promptString = promptToString(prompt);
  const intent = state.intent || 'edit';
  const scope = state.scope || promptString;
  const relevantFiles = state.relevantFiles ?? [];
  const aiCredentials = state.aiCredentials;

  const systemPrompt = (await deps.promptLoader.load('planner')) + OUTPUT_CONTRACT;

  const previousValidation =
    state.planErrors?.length || state.planWarnings?.length
      ? {
          previousPlan: {
            summary: state.planSummary,
            steps: state.planSteps,
            design: state.planDesign,
            newFiles: state.planNewFiles,
          },
          errors: state.planErrors,
          warnings: state.planWarnings,
        }
      : undefined;

  const context = JSON.stringify({
    intent,
    scope,
    relevantFiles,
    websiteCategory: state.websiteCategory,
    websiteType: state.websiteType,
    needsIntegration: state.needsIntegration,
    ...(state.managedDatabase && { managedDatabase: MANAGED_DB_NOTE }),
    userRequest: prompt,
    designSpec: state.designSpec,
    componentsToInstall: state.componentsToInstall,
    databaseStatus: state.databaseStatus,
    ...(previousValidation && { previousValidation }),
  });

  const messages: ToolLoopMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: promptToString(buildPromptContent(`Analyzer output: ${context}`, prompt)) },
  ];

  try {
    const loopResult = await runToolLoop(
      deps,
      state,
      (ctx, docs) => buildPlanningToolSet(ctx, docs),
      messages,
      'planner',
      aiCredentials,
      10,
    );

    const resultText = loopResult.finalContent;
    let parsed = parseStructuredOutput(resultText);
    let repaired = false;
    if (!parsed.ok) {
      // One in-node repair re-ask (review role, non-streaming) before falling
      // back; wrapNode's retry stays the outer backstop.
      const repair = await attemptJsonRepair(
        deps,
        aiCredentials,
        'Produce the implementation plan JSON object.',
        resultText,
        parsed.error,
      );
      if (repair.ok) {
        parsed = repair;
        repaired = true;
        deps.logger.log('Planner output auto-repaired after malformed JSON');
      } else {
        deps.logger.warn(`Planner JSON parse failed after repair attempt: ${parsed.error}`);
      }
    }
    let result: Record<string, unknown> = parsed.ok ? parsed.value : {};
    let steps: string[] = Array.isArray(result.steps) ? (result.steps as string[]) : [];

    if (!steps.length) {
      deps.logger.warn('Planner returned empty steps; using fallback plan');
      steps = [`Implement: ${promptString}`];
      result = { ...result, summary: result.summary || `Implement ${promptString}`, design: result.design || '', newFiles: result.newFiles || [] };
    }

    const todos = steps.map((step, i) => ({ id: String(i + 1), content: step, status: 'pending' as const }));

    return {
      planSummary: (result.summary as string) || '',
      planSteps: steps,
      planDesign: (result.design as string) || '',
      planNewFiles: Array.isArray(result.newFiles) ? (result.newFiles as string[]) : [],
      todos,
      packagesToInstall: state.packagesToInstall ?? [],
      messages: [
        { role: 'assistant', content: `Planned ${steps.length} steps` },
        ...(repaired ? [{ role: 'assistant', content: 'Planner output auto-repaired after malformed JSON' }] : []),
      ],
    };
  } catch (e) {
    deps.logger.error(`Planner node failed: ${e instanceof Error ? e.message : String(e)}`);
    return {
      planSummary: 'Implement requested changes',
      planSteps: [`Implement: ${promptString}`],
      planDesign: '',
      planNewFiles: [],
      todos: [{ id: '1', content: promptString, status: 'pending' }],
      error: e instanceof Error ? e.message : String(e),
      messages: [{ role: 'assistant', content: `Planning error: ${e instanceof Error ? e.message : String(e)}` }],
    };
  }
}
