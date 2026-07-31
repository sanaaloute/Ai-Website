"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.plannerNode = plannerNode;
const types_1 = require("../../../types");
const tools_1 = require("../tools");
const structured_output_service_1 = require("../services/structured-output.service");
const OUTPUT_CONTRACT = `

Your FINAL message must be ONLY a JSON object of this exact shape — no markdown fences, no commentary, no tool calls after it:
{"summary":"...","steps":["Step 1: [Action] in [file path]"],"design":"...","newFiles":[]}`;
const MANAGED_DB_NOTE = 'Managed Postgres is provisioned for this project: DATABASE_URL is set in .env. Use it (Prisma or a postgres client) for persistence instead of PocketBase/local storage; define the schema via SQL migrations or a Prisma schema in db/.';
async function plannerNode(state, deps) {
    const prompt = state.prompt;
    const promptString = (0, types_1.promptToString)(prompt);
    const intent = state.intent || 'edit';
    const scope = state.scope || promptString;
    const relevantFiles = state.relevantFiles ?? [];
    const aiCredentials = state.aiCredentials;
    const systemPrompt = (await deps.promptLoader.load('planner')) + OUTPUT_CONTRACT;
    const previousValidation = state.planErrors?.length || state.planWarnings?.length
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
    const messages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: (0, types_1.promptToString)((0, types_1.buildPromptContent)(`Analyzer output: ${context}`, prompt)) },
    ];
    try {
        const loopResult = await (0, tools_1.runToolLoop)(deps, state, (ctx, docs) => (0, tools_1.buildPlanningToolSet)(ctx, docs), messages, 'planner', aiCredentials, 10);
        const resultText = loopResult.finalContent;
        let parsed = (0, structured_output_service_1.parseStructuredOutput)(resultText);
        let repaired = false;
        if (!parsed.ok) {
            const repair = await (0, structured_output_service_1.attemptJsonRepair)(deps, aiCredentials, 'Produce the implementation plan JSON object.', resultText, parsed.error);
            if (repair.ok) {
                parsed = repair;
                repaired = true;
                deps.logger.log('Planner output auto-repaired after malformed JSON');
            }
            else {
                deps.logger.warn(`Planner JSON parse failed after repair attempt: ${parsed.error}`);
            }
        }
        let result = parsed.ok ? parsed.value : {};
        let steps = Array.isArray(result.steps) ? result.steps : [];
        if (!steps.length) {
            deps.logger.warn('Planner returned empty steps; using fallback plan');
            steps = [`Implement: ${promptString}`];
            result = { ...result, summary: result.summary || `Implement ${promptString}`, design: result.design || '', newFiles: result.newFiles || [] };
        }
        const todos = steps.map((step, i) => ({ id: String(i + 1), content: step, status: 'pending' }));
        return {
            planSummary: result.summary || '',
            planSteps: steps,
            planDesign: result.design || '',
            planNewFiles: Array.isArray(result.newFiles) ? result.newFiles : [],
            todos,
            packagesToInstall: state.packagesToInstall ?? [],
            messages: [
                { role: 'assistant', content: `Planned ${steps.length} steps` },
                ...(repaired ? [{ role: 'assistant', content: 'Planner output auto-repaired after malformed JSON' }] : []),
            ],
        };
    }
    catch (e) {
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
//# sourceMappingURL=planner.node.js.map