# AI-Website Backend Agentic Workflow Documentation

> Auto-generated architectural documentation for the LangGraph-based AI website generation backend.

## Table of Contents

1. [Overview](#overview)
2. [Workflow](#workflow)
3. [State](#state)
4. [Conditional Edges](#conditional-edges)
5. [Loops](#loops)
6. [Retry Strategy](#retry-strategy)
7. [Memory](#memory)
8. [Tools](#tools)
9. [External Services](#external-services)
10. [Models](#models)
11. [Error Handling](#error-handling)
12. [Streaming](#streaming)
13. [Human in the Loop](#human-in-the-loop)
14. [Configuration](#configuration)

---

## 1. Overview

The backend implements an agentic AI workflow built with **LangGraph** (`@langchain/langgraph`). The workflow takes a user prompt and generates or edits a complete React + Vite + PocketBase website inside a remote **E2B sandbox**. It orchestrates a graph of specialized agents (planner, executor, reviewer, debugger, QA, finalizer) that work iteratively, with retry loops, checkpoint persistence, and human-in-the-loop review gates.

The graph is compiled once by `AgentService` with a custom `BaseCheckpointSaver` (`AgentPersistenceService`) backed by **Supabase PostgreSQL**. All long-running jobs are queued via **BullMQ** on **Redis** and executed by `AgentProcessor`, which enforces job-level timeouts, cancellation, and concurrency limits. Events are streamed back to the frontend through **Server-Sent Events (SSE)** over Redis Pub/Sub.

### Key design decisions

- **Single `StateGraph`**: `buildAgentGraph()` in `backend/src/modules/agent/graph.ts` registers 17 top-level nodes and 6 conditional routers.
- **LLM-driven + deterministic nodes**: Some nodes run LLM tool loops (analyzer, planner, executor, reviewer, debugger); others are deterministic tools (template_selector, type_checker, file_state_tracker, QA substages).
- **Separate retry budgets**: `reviewRetryCount` funds the review↔debugger loop; `retryCount` funds the verification→executor loop. They do not share the same budget.
- **No LangGraph interrupts / human-in-the-loop nodes**: The human-in-the-loop interaction is implemented at the service layer by emitting a `review_max_reached` event when review retries are exhausted. ⚠ Inferred: the project does not use `interrupt_before` or `interrupt_after`.
- **Persistence**: LangGraph checkpoints are stored in Supabase; Redis stores operational state (sessions, cancellation, rate limits, sandbox metadata).
- **No LangSmith / OpenTelemetry**: Observability is limited to structured logs (`[llm-usage]`, `[dlq]`) and SSE events. ⚠ Inferred: no LangSmith tracing integration found.

---

## 2. Workflow

### 2.1 Graph entry and orchestration

```
START → coordinator → analyzer → [router] → ... → finalize → END
```

| Node | File | Type | Purpose |
|------|------|------|---------|
| `START` | — | terminal | LangGraph entry point. |
| `coordinator` | `backend/src/modules/agent/nodes/coordinator.node.ts` | deterministic | Produces a status message based on the current `workflow` and `retryCount` (e.g., "Designing your ecommerce website…"). |
| `analyzer` | `backend/src/modules/agent/nodes/analyzer.node.ts` | LLM | Classifies user intent (`new_app`, `edit`, `debug`, `chat`, `review_fix`), selects the website category/type, extracts scope and relevant files, and decides if clarification is needed. Loads up to 5 `generation_summary` memories from long-term storage. |

### 2.2 Workflow branches

After `analyzer`, the graph branches based on `routeAfterAnalyzer`:

| Branch | Condition | Path |
|--------|-----------|------|
| `review_fix` | `workflow === 'review_fix'` | → `executor` (human-in-the-loop continuation) |
| `chat` | `workflow === 'chat'` | → `answer_generator` → `finalize` → `END` |
| `needs clarification` | `needsClarification === true` | → `finalize` → `END` |
| `new_app` | `workflow === 'new_app'` | → `designer` → `component_selector` → `template_selector` → `database_initializer` → `planner` → `pre_flight_validator` → `executor` |
| `debug` | `workflow === 'debug'` | → `debugger` → `reviewer` |
| `db-backed edit` | `needsIntegration` truthy | → `database_initializer` → `executor` |
| `surgical edit` | default | → `executor` |

### 2.3 Planning & design nodes

| Node | File | Type | Purpose |
|------|------|------|---------|
| `designer` | `backend/src/modules/agent/nodes/designer.node.ts` | LLM (tool loop) | Generates a structured `DesignSpec` (colors, typography, spacing, animations, rules). For `new_app`, starts a parallel template copy. |
| `component_selector` | `backend/src/modules/agent/nodes/component-selector.node.ts` | LLM (tool loop) | Selects the shadcn/ui components to install for the chosen design/category. |
| `template_selector` | `backend/src/modules/agent/nodes/template-selector.node.ts` | deterministic / tool | Copies the chosen category template into the E2B sandbox in one batched upload, pre-installs selected shadcn components, captures a `templateDigest` of key files, and configures PocketBase. |
| `database_initializer` | `backend/src/modules/agent/nodes/database-initializer.node.ts` | deterministic / tool | Verifies/seeds PocketBase collections for the selected category. |
| `planner` | `backend/src/modules/agent/nodes/planner.node.ts` | LLM (tool loop) | Converts the analyzer output into a concrete plan: `planSummary`, `planSteps`, `planDesign`, `planNewFiles`, and `todos`. |
| `pre_flight_validator` | `backend/src/modules/agent/nodes/pre-flight-validator.node.ts` | LLM + deterministic | Validates the plan for forbidden paths/shell patterns and corrects the plan via LLM; always forwards to `executor`. |

### 2.4 Execution nodes

| Node | File | Type | Purpose |
|------|------|------|---------|
| `executor` | `backend/src/modules/agent/nodes/executor.node.ts` | LLM + tool loop | The main code-writing agent. Runs a tool loop with file, search, edit, install, and MCP tools. Reads the design spec, plan, and retry context; writes/modifies files. |
| `file_state_tracker` | `backend/src/modules/agent/nodes/file-state-tracker.node.ts` | deterministic | Writes a `.agent_state/file_manifest.json` manifest tracking created/modified/deleted files and protected paths. |
| `type_checker` | `backend/src/modules/agent/nodes/type-checker.node.ts` | deterministic | Runs `npx tsc --noEmit` inside the sandbox and reports `typeCheckPassed` / `typeCheckErrors`. |

### 2.5 Review & debug nodes

| Node | File | Type | Purpose |
|------|------|------|---------|
| `reviewer` | `backend/src/modules/agent/nodes/reviewer.node.ts` | LLM (read-only tool loop) | Reviews all files written by the executor. Determines `reviewPassed`, produces `reviewIssues`, `reviewSuggestions`, and `reviewTodos`. Includes a deterministic scaffold guard that auto-fails a `new_app` whose Home page still contains placeholder text. |
| `debugger` | `backend/src/modules/agent/nodes/debugger.node.ts` | LLM (tool loop) | Fixes reviewer-reported issues or a user-reported bug with the smallest possible change. Context distinguishes "reviewer-recall" from "debug workflow". |

### 2.6 Verification nodes

`verification` is a single LangGraph node that runs five parallel QA substages. The substages are **not** registered as top-level graph nodes; they are async functions called inside `verification.node.ts`.

| Node / Sub-stage | File | Type | Purpose |
|------|------|------|---------|
| `verification` | `backend/src/modules/agent/nodes/verification.node.ts` | orchestrator | Ensures the preview server is running, reads routes, and runs the QA substages in parallel. |
| `visual_qa` | `backend/src/modules/agent/nodes/visual-qa.node.ts` | deterministic | Playwright screenshots per route; checks HTTP status, page title, body text, and browser console errors. |
| `functional_qa` | `backend/src/modules/agent/nodes/functional-qa.node.ts` | deterministic | Playwright checks PocketBase-backed images, list → detail navigation, and page loads. |
| `a11y_reviewer` | `backend/src/modules/agent/nodes/a11y-reviewer.node.ts` | deterministic | Runs `axe-core` accessibility audit per route. |
| `e2e_test_generator` | `backend/src/modules/agent/nodes/e2e-test-generator.node.ts` | LLM | Generates a Playwright TypeScript spec and runs it in a temporary directory. |
| `security_reviewer` | `backend/src/modules/agent/nodes/security-reviewer.node.ts` | deterministic | Regex scan for `dangerouslySetInnerHTML`, `eval`, `new Function`, `innerHTML=`, `document.write`, and hardcoded secrets. |
| `increment_retry` | `backend/src/modules/agent/nodes/increment-retry.node.ts` | deterministic | Bumps `retryCount` before routing the verification loop back to `executor`. |

### 2.7 Finalization nodes

| Node | File | Type | Purpose |
|------|------|------|---------|
| `answer_generator` | `backend/src/modules/agent/nodes/answer-generator.node.ts` | LLM | Answers a user question about the existing codebase without editing files. |
| `finalize` | `backend/src/modules/agent/nodes/finalize.node.ts` | deterministic | Runs `npm install` if needed, ensures the preview server is running, and returns `previewUrl` + `summary`. |
| `END` | — | terminal | LangGraph terminal state. |

---

## 3. State

The state schema is defined in `backend/src/modules/agent/state.ts` using `Annotation.Root()`. All fields are optional unless noted.

### 3.1 Input & identity

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `prompt` | `PromptContent` | User's current request. | Initial state |
| `sandboxId` | `string` | E2B sandbox identifier. | Initial state, `template_selector`, `executor`, `finalize` |
| `projectId` | `string \| undefined` | Project identifier. | Initial state |
| `userId` | `string \| undefined` | User identifier. | Initial state |
| `chatHistory` | `ChatMessage[]` | Previous chat turns. | Initial state |
| `aiCredentials` | `AiCredential[]` | Resolved LLM API keys. | Initial state |

### 3.2 Workflow & category

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `workflow` | `'new_app' \| 'edit' \| 'debug' \| 'chat' \| 'review_fix' \| undefined` | Current branch of the workflow. | `analyzer`, initial state, `resumeReview` |
| `websiteCategory` | `string \| undefined` | Selected template category (e.g., `ecommerce`). | `analyzer` |
| `websiteType` | `string \| undefined` | Site type (e.g., `landing_page`). | `analyzer` |
| `templateId` | `string \| undefined` | Selected template id. | `template_selector` |
| `templateLoaded` | `boolean \| undefined` | Whether the template was copied. | `template_selector` |

### 3.3 Integrations & cache

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `needsIntegration` | `string \| null \| undefined` | Integration need (e.g., `pocketbase`). | `analyzer` |
| `userPocketbaseConnected` | `boolean \| undefined` | User PocketBase connection flag. | — |
| `dbSchemaTemplate` | `Record<string, unknown> \| undefined` | Schema template for PocketBase. | `template_selector` |
| `templateDigest` | `Record<string, string> \| undefined` | Key template files cached for the executor's first pass. | `template_selector` |

### 3.4 Design & database

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `designSpec` | `DesignSpec \| undefined` | Structured design system. | `designer` |
| `databaseStatus` | `DatabaseStatus \| undefined` | PocketBase verification/seeding result. | `database_initializer` |
| `databaseReady` | `boolean \| undefined` | Whether PocketBase is ready. | `database_initializer` |

### 3.5 Orchestration & counters

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `retryCount` | `number` | Verification → executor retry budget. | `increment_retry`, initial state |
| `reviewRetryCount` | `number` | Reviewer → debugger retry budget. | `reviewer`, `debugger`, initial state |
| `executorLoopCount` | `number` | Number of executor passes. | `executor` |
| `lastVerificationStage` | `string \| undefined` | Last failing QA sub-stage. | `reviewer`, `debugger`, `verification` |
| `verificationFailures` | `string[] \| undefined` | Capped history of failures (last 20). | `reviewer`, `debugger`, `verification` |
| `needsClarification` | `boolean \| undefined` | Whether the analyzer needs clarification. | `analyzer` |
| `clarificationQuestions` | `string[] \| undefined` | Questions to ask the user. | `analyzer` |
| `previewHealthy` | `boolean \| undefined` | Preview server health. | `verification` |
| `routesSource` | `string \| undefined` | Cached `src/lib/routes.ts` content. | `verification` |

### 3.6 Analyzer & bug analysis

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `intent` | `string \| undefined` | Classified intent. | `analyzer` |
| `scope` | `string \| undefined` | Summarized scope of work. | `analyzer` |
| `relevantFiles` | `string[] \| undefined` | Files identified by analyzer. | `analyzer` |
| `bugErrorType` | `string \| undefined` | Categorized bug type. | `debugger` |
| `bugAffectedFiles` | `string[] \| undefined` | Files implicated by bug fix. | `debugger` |
| `bugRootCause` | `string \| undefined` | Root cause explanation. | `debugger` |

### 3.7 Planner & pre-flight

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `planSummary` | `string \| undefined` | High-level plan summary. | `planner` |
| `planSteps` | `string[] \| undefined` | Concrete plan steps. | `planner`, `pre_flight_validator` |
| `planDesign` | `string \| undefined` | Design notes from planner. | `planner`, `pre_flight_validator` |
| `planNewFiles` | `string[] \| undefined` | New files to create. | `planner`, `pre_flight_validator` |
| `todos` | `TodoItem[] \| undefined` | Current task list. | `planner`, `pre_flight_validator`, `executor`, `reviewer`, `debugger`, `finalize` |
| `planValid` | `boolean \| undefined` | Pre-flight validation result. | `pre_flight_validator` |
| `planErrors` | `string[] \| undefined` | Plan validation errors. | `pre_flight_validator` |
| `planWarnings` | `string[] \| undefined` | Plan validation warnings. | `pre_flight_validator` |

### 3.8 Execution

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `filesWritten` | `FileWritten[] \| undefined` | Files changed by executor/debugger. | `executor`, `debugger` |
| `packagesInstalled` | `string[] \| undefined` | Packages successfully installed. | `executor` |
| `packagesToInstall` | `string[] \| undefined` | Packages requested by planner. | `planner`, `template_selector` |
| `packagesFailed` | `PackageFailure[] \| undefined` | Failed package installs. | `executor` |
| `componentsToInstall` | `string[] \| undefined` | shadcn components to install. | `component_selector` |

### 3.9 Type check

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `typeCheckPassed` | `boolean \| undefined` | Result of `tsc --noEmit`. | `type_checker` |
| `typeCheckErrors` | `string[] \| undefined` | TypeScript errors. | `type_checker` |

### 3.10 Review & verification

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `visualIssues` | `string[] \| undefined` | Visual QA issues. | `verification` |
| `functionalIssues` | `string[] \| undefined` | Functional QA issues. | `verification` |
| `a11yIssues` | `string[] \| undefined` | Accessibility issues. | `verification` |
| `e2eFailures` | `string[] \| undefined` | E2E test failures. | `verification` |
| `e2eTestsWritten` | `string[] \| undefined` | Paths of generated E2E specs. | `verification` |
| `securityIssues` | `string[] \| undefined` | Security audit issues. | `verification` |
| `screenshots` | `{ path, route }[] \| undefined` | Screenshot paths from visual QA. | `verification` |
| `reviewPassed` | `boolean \| undefined` | Reviewer pass/fail verdict. | `reviewer` |
| `reviewIssues` | `string[] \| undefined` | Reviewer issues. | `reviewer` |
| `reviewSuggestions` | `string[] \| undefined` | Reviewer suggestions. | `reviewer` |
| `reviewTodos` | `TodoItem[] \| undefined` | Fix todos from reviewer. | `reviewer` |

### 3.11 Debugger, chat, finalization

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `debugFixed` | `boolean \| undefined` | Debugger believes it fixed the issue. | `debugger` |
| `debugRemainingErrors` | `string[] \| undefined` | Errors remaining after debug. | `debugger` |
| `chatAnswer` | `string \| undefined` | Generated chat answer. | `answer_generator` |
| `previewUrl` | `string \| undefined` | Final preview URL. | `finalize` |
| `summary` | `string \| undefined` | Final user-facing summary. | `finalize` |
| `error` | `string \| undefined` | Hard error / failure message. | `executor`, `template_selector`, `finalize`, `answer_generator`, etc. |

### 3.12 Streaming / messaging reducer

| Field | Type | Purpose | Written by |
|-------|------|---------|------------|
| `messages` | `ChatMessage[]` (reducer: `concat`) | Accumulated assistant/status messages. | Every node appends |

---

## 4. Conditional Edges

All routing functions live in `backend/src/modules/agent/graph.ts`.

### 4.1 `routeAfterAnalyzer`

```typescript
if (state.workflow === 'review_fix') return 'executor';
if (state.needsClarification) return 'finalize';
if (state.workflow === 'chat') return 'answer_generator';
if (state.workflow === 'new_app') return 'designer';
if (state.workflow === 'debug') return 'debugger';
if (state.needsIntegration) return 'database_initializer';
return 'executor';
```

### 4.2 `routeAfterDesigner`

Always returns `'component_selector'`.

### 4.3 `routeAfterComponentSelector`

Always returns `'template_selector'`.

### 4.4 `routeAfterDatabaseInitializer`

```typescript
if (state.workflow === 'new_app') return 'planner';
return 'executor';
```

### 4.5 `routeAfterPlanner`

Always returns `'pre_flight_validator'`.

### 4.6 `routeAfterPreFlightValidator`

Always returns `'executor'`.

### 4.7 `routeAfterDebugger`

Always returns `'reviewer'`.

### 4.8 `routeAfterFileStateTracker`

```typescript
if (state.error) return 'reviewer';
if (loopCount >= 3) return 'reviewer';
if (allCompleted) return 'type_checker';
return 'executor';
```

### 4.9 `routeAfterTypeChecker`

```typescript
if (state.typeCheckPassed === false) return 'executor';
return 'reviewer';
```

### 4.10 `routeAfterReviewer`

```typescript
if (state.reviewPassed) return 'verification';
if ((state.reviewRetryCount ?? 0) < MAX_REVIEW_RETRIES) return 'debugger';
return 'finalize';
```

### 4.11 `routeAfterVerification`

```typescript
const hasIssues = visualIssues.length > 0 || functionalIssues.length > 0 ||
                  a11yIssues.length > 0 || e2eFailures.length > 0 ||
                  securityIssues.length > 0;
if (!hasIssues) return 'finalize';
if ((state.retryCount ?? 0) < MAX_VERIFICATION_RETRIES) return 'increment_retry';
return 'finalize';
```

---

## 5. Loops

| Loop | Nodes | Exit condition |
|------|-------|----------------|
| **Execution loop** | `executor → file_state_tracker → executor` | Exits when all todos are completed, a node error occurs, or `executorLoopCount >= 3`. |
| **Type-check fix loop** | `executor → file_state_tracker → type_checker → executor` | Exits when `typeCheckPassed === true`. |
| **Review fix loop** | `reviewer → debugger → reviewer` | Exits when `reviewPassed === true` or `reviewRetryCount >= MAX_REVIEW_RETRIES` (3). |
| **Verification fix loop** | `reviewer → verification → increment_retry → executor → … → reviewer` | Exits when no QA issues remain or `retryCount >= MAX_VERIFICATION_RETRIES` (3). |
| **New-app linear planning chain** | `designer → component_selector → template_selector → database_initializer → planner → pre_flight_validator → executor` | One-shot; no loop. |

---

## 6. Retry Strategy

Retries are implemented at three layers.

### 6.1 Node-level retry (`wrapNode`)

- File: `backend/src/modules/agent/graph.ts:86-174`
- Every graph node is wrapped by `wrapNode(name, fn)` before registration.
- Retries up to `AGENT_MAX_NODE_ATTEMPTS` (default 3) with linear backoff (`1000 * attempt` ms).
- Retries on node exceptions or when the node returns a truthy `error` string.
- Cancellation is never retried; `CancelledError` is thrown immediately when the signal is aborted.
- If retries are exhausted, the last failed result is returned so downstream routing still applies, or the last exception is re-thrown.

### 6.2 Tool-level retry (`executeToolCall`)

- File: `backend/src/modules/agent/tools/tool-executor.ts:42-105`
- Retries up to 3 attempts with backoff (`500 * attempt` ms).
- Deterministic errors (`DeterministicToolError`) are returned immediately instead of being retried. Examples: Zod validation errors, path traversal, protected-path violations, exact-match misses, invalid todo ordering.
- Cancellation aborts the retry loop immediately.
- Tool results are truncated to `AGENT_TOOL_RESULT_MAX_CHARS` (default 20,000) before being fed back to the LLM.

### 6.3 LLM failover (`AiGatewayService`)

- File: `backend/src/lib/ai-gateway.service.ts`
- The model resolver returns an ordered sequence of models/providers per node role.
- If a model returns `503/429`, the gateway backs off `500 ms × index`.
- On network error, idle timeout (`AI_STREAM_IDLE_TIMEOUT_MS` = 2 min), or total timeout (`AI_STREAM_TOTAL_TIMEOUT_MS` = 20 min), the gateway fails over to the next model/provider in the sequence.

### 6.4 Job-level retry (`AgentProcessor`)

- File: `backend/src/modules/agent/agent.processor.ts`
- BullMQ jobs are configured with `attempts: 2` and exponential backoff (`delay: 5000`).
- A retried job resumes from the latest LangGraph checkpoint by using a deterministic `threadId` and `resume: job.attemptsMade > 0`.
- On exhaustion, the worker logs a `[dlq]` dead-letter marker.

### 6.5 Loop budgets

| Budget | Constant | Default | Governs |
|--------|----------|---------|---------|
| Node attempts | `AGENT_MAX_NODE_ATTEMPTS` | 3 | `wrapNode` retries per node |
| Review retries | `MAX_REVIEW_RETRIES` | 3 | `reviewer ↔ debugger` loop |
| Verification retries | `MAX_VERIFICATION_RETRIES` | 3 | `verification → executor` loop |
| Executor loop cap | `executorLoopCount` | 3 | `executor → file_state_tracker` loop |
| Tool attempts | `MAX_TOOL_ATTEMPTS` | 3 | `executeToolCall` |
| Recursion limit | `AGENT_RECURSION_LIMIT` | 50 | `workflow.stream(...)` |
| Job timeout | `AGENT_JOB_TIMEOUT_MS` | 30 min | `AgentProcessor` AbortController |

---

## 7. Memory

### 7.1 Short-term memory

| Store | Implementation | TTL | Used for |
|-------|----------------|-----|----------|
| Redis (shared) | `RedisService` — `ioredis` | session/job scoped | BullMQ queue, cancellation flags, job event pub/sub, rate-limit counters, sandbox metadata, session cache |
| Live sandbox objects | In-process `Map<string, Sandbox>` | process lifetime | Non-serializable E2B `Sandbox` handles |
| In-flight context | Graph state | run lifetime | `messages`, `todos`, `filesWritten`, `verificationFailures` (last 20), `previousFilesWritten` (last 50) |
| Tool loop context | `AgentContext` | node lifetime | `SandboxProvider`, `FileManifest`, `CallbackStreamWriter`, `todos` |

### 7.2 Long-term memory

| Store | Implementation | Used for |
|-------|----------------|----------|
| LangGraph checkpoints | `AgentPersistenceService` → `agent_checkpoints` (Supabase) | Resumable graph state across BullMQ retries; pruned to last 20 per thread |
| Pending writes | `AgentPersistenceService` → `agent_writes` (Supabase) | LangGraph `putWrites` channel values |
| Generation audit log | `project_generations` (Supabase) | Status, error, summary, preview URL, timestamps |
| Project memories | `agent_memories` (Supabase) | `generation_summary` keyed by `(user_id, project_id)`; loaded by `analyzer` |
| Local project store | `.agent_store/*.json` | `save_project` tool snapshots |
| E2B sandbox filesystem | `/home/user/app` | Generated code, `node_modules`, Vite preview, PocketBase data, snapshots |

### 7.3 Context compression

- `templateDigest`: template-selector captures only key files and caps total size at ~16,000 chars.
- `previousFilesWritten`: executor receives only the last 50 files (path + status, no content).
- `verificationFailures`: capped at the most recent 20 entries.
- Tool results: truncated to `AGENT_TOOL_RESULT_MAX_CHARS` (default 20,000).
- Chat history: analyzer uses only the last 6 messages.
- File contents for answer generator: at most 5 files, each capped at 2,000 chars.
- Checkpoints: file contents are stripped before persistence; files live in the sandbox and are emitted as `file_update` events.

---

## 8. Tools

Tools are organized in `backend/src/modules/agent/tools/` and registered per node through `buildToolSet`, `buildPlanningToolSet`, or `buildReadOnlyToolSet`.

### 8.1 Filesystem tools

| Tool | Mutates? | Purpose |
|------|----------|---------|
| `read_file` | No | Read file contents with optional line range. |
| `write_file` | Yes | Create/overwrite file; auto-converts `.jsx` → `.tsx` and `src/*.js` → `.ts`; updates manifest. |
| `edit_file` | Yes | Apply edits using `// ... existing code ...` anchors; runs `tsc` and reverts on syntax error. |
| `search_replace` | Yes | Replace one unique string occurrence; runs `tsc` after edit. |
| `list_files` | No | List files in workspace, optionally recursive. |
| `delete_file` | Yes | Delete file/directory; updates manifest. |
| `copy_file` | Yes | Duplicate file. |
| `rename_file` | Yes | Move/rename file; updates manifest. |

### 8.2 Search & web tools

| Tool | Mutates? | Purpose |
|------|----------|---------|
| `grep` | No | Regex search via `grep -r -n` in workspace. |
| `code_search` | No | Keyword search scoring by relevance. |
| `web_search` | No | DuckDuckGo HTML search; returns top 5 results. |
| `web_crawl` | No | Fetch URL, strip HTML, return title + text (max 8k chars). |

### 8.3 Build, package & verification tools

| Tool | Mutates? | Purpose |
|------|----------|---------|
| `run_type_checks` | No | Run `npx tsc --noEmit --skipLibCheck`. |
| `add_dependency` | Yes (records) | Add npm package to `package.json`; actual install deferred to `finalize`. |
| `run_command` | Depends | Arbitrary shell command in `/home/user/app` (5-min timeout). |
| `fetch_preview` | No | Fetch rendered HTML from preview URL. |
| `read_logs` | No | Read Vite logs. |

### 8.4 Database & integration tools

| Tool | Mutates? | Purpose |
|------|----------|---------|
| `setup_pocketbase` | No | Inspect PocketBase URL/collections/records. |
| `execute_sql` | No | Stage a SQL query for Supabase (does not execute). |
| `get_supabase_project_info` | No | Return project ID/org slug only. |
| `get_supabase_table_schema` | No | Report which table a query would target. |
| `add_integration` | No | Display Supabase integration prompt. |

### 8.5 Project & state tools

| Tool | Mutates? | Purpose |
|------|----------|---------|
| `save_project` | Yes | Snapshot all code files to local SQLite `.agent_store`. |
| `update_todos` | Yes | Update the in-memory `todos` list; enforces sequential order and no-shrink rule. |
| `query_manifest` | No | Query file manifest status and changed files. |

### 8.6 MCP docs tools (Context7)

Resolved via `DocsMcpServerService` and injected through `AgentMcpToolService`.

| Tool | Purpose |
|------|---------|
| `docs_context7_resolve_library` | Resolve a library name to a Context7 ID. |
| `docs_context7_query` | Fetch docs for a Context7 library ID. |
| `docs_framework`, `docs_react`, `docs_vite`, `docs_node`, `docs_pocketbase`, `docs_playwright`, `docs_shadcn`, `docs_tailwind`, `docs_framer_motion`, `docs_zod`, `docs_react_hook_form`, `docs_supabase_js`, `docs_stripe` | Framework-specific documentation shortcuts. |

### 8.7 MCP shadcn tools

Resolved via `ShadcnMcpServerService`.

| Tool | Mutates? | Purpose |
|------|----------|---------|
| `shadcn_search` | No | Search shadcn/ui registry. |
| `shadcn_view` | No | View registry item details. |
| `shadcn_install` | Yes | Install component via `npx shadcn@latest add` ⚠ removed from planner/reviewer/executor tool sets; installed deterministically by `template_selector`. |
| `shadcn_init` | Yes | Initialize shadcn/ui in sandbox ⚠ removed from planner/reviewer/executor tool sets. |

### 8.8 Tool set distribution by node

| Tool set | Used by | Notes |
|----------|---------|-------|
| `buildToolSet` | `executor`, `debugger` | All 23 native tools + MCP docs/shadcn search/view. |
| `buildPlanningToolSet` | `planner`, `designer`, `component_selector` | Read-only tools + `update_todos` + MCP docs. No file mutation. |
| `buildReadOnlyToolSet` | `reviewer` | Read-only exploration + `run_type_checks` + MCP docs. No mutation. |

---

## 9. External Services

| Service | Connection | Purpose |
|---------|------------|---------|
| **E2B** | `E2B_API_KEY` | Remote sandbox lifecycle (create, attach, kill, renew), file system, command execution, Vite preview, PocketBase hosting. |
| **Supabase PostgreSQL** | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | User/project/auth/billing data, LangGraph checkpoints (`agent_checkpoints`, `agent_writes`, `agent_memories`, `project_generations`). |
| **Redis** | `REDIS_URL` | BullMQ, rate limits, sessions, cancellation, event pub/sub, sandbox state. |
| **TokenFree API** | `TOKENFREE_BASE_URL`, `TOKENFREE_API_KEY` (platform key) | Default LLM gateway (models: `kimi-k2.5`, `qwen-max`). |
| **OpenRouter** | `OPENROUTER_API_KEY` (platform key, optional) | `openai/gpt-4.1`, `google/gemini-2.0-flash-001`. |
| **Ollama Cloud** | `OLLAMA_CLOUD_API_KEY` (platform key, optional) | `gpt-oss:120b-cloud`, `qwen3-coder:480b-cloud`. |
| **Kie AI** | `KIE_AI_API_KEY` (platform key, optional) | `gpt-4o`. |
| **Context7** | `CONTEXT7_API_KEY` (optional) | Documentation retrieval for MCP docs tools. |
| **shadcn/ui Registry** | `https://ui.shadcn.com/r` | Component registry search and installation. |
| **Paddle** | `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET` (optional) | Billing/checkout/webhooks. |
| **Vercel** | `VERCEL_TOKEN` (optional) | Managed deployments. |
| **GitHub** | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_TOKEN` (optional) | OAuth and template repository access. |
| **PocketBase** | inside E2B sandbox | Local backend for auth, database, file storage per generated app. |

---

## 10. Models

### 10.1 Model resolver

- File: `backend/src/modules/agent/services/model-resolver.service.ts`
- Roles map to node types:
  - `reasoning`: `coordinator`, `analyzer`, `designer`, `component_selector`, `planner`, `pre_flight_validator`, `answer_generator`
  - `code`: `executor`, `debugger`, `e2e_test_generator`, `database_initializer`, `type_checker`
  - `review`: `reviewer`, `visual_qa`, `functional_qa`, `a11y_reviewer`, `security_reviewer`
  - `fast`: `design_tokens` (⚠ not a graph node; inferred internal usage)
- Per-role temperature:
  - `reasoning`: 0.3
  - `code`: 0.3
  - `review`: 0.2
  - `fast`: 0.7
- Default allowed models: `kimi-k2.5`, `qwen-max`.
- `AI_MAX_TOKENS` is optional and caps response length when set.

### 10.2 Provider resolution

- All AI calls use platform-owned provider keys (BYOK removed): `PlatformCredentialsService.getCredentials()` delegates to `AiPlatformConfigService`, which merges admin-dashboard overrides from Postgres (`platform_ai_provider_configs` / `platform_ai_role_models`) over the env bootstrap (`TOKENFREE_API_KEY`, `OPENROUTER_API_KEY`, `OLLAMA_CLOUD_API_KEY`, `KIE_AI_API_KEY`, ordered by `AI_PROVIDER_PRIORITY`). DB rows override env per item (key, priority, models); env remains the bootstrap fallback and production still refuses to boot without at least one env key.
- The config snapshot is loaded asynchronously and revalidated every ~30s (fail-open: DB errors keep the last snapshot); admin writes trigger an immediate `refresh()` in the serving process. Admin-managed keys are stored AES-256-GCM encrypted (`enc:v1:` payloads via `EncryptionService`) and never logged.
- The AI gateway fails over through the credential list in priority order, subject to the per-provider circuit breaker. Per-provider model lists (admin override or registry default) gate which requested models a provider candidate serves.
- The model resolver builds an ordered sequence of models to try: a DB role override when the admin set one, else the env/default path (role primary, then the default model, then the full allowed list). The allowlist is the union of `AI_ALLOWED_MODELS` and every provider's effective models.

### 10.3 Streaming modes

- `chatCompletionsStream`: text-only streaming.
- `chatCompletionsWithToolsStream`: streams content + tool-call deltas; tool calls are executed mid-stream.
- Both use idle timeout (2 min) and total timeout (20 min) watchdogs; tool execution suspends the idle timer.

---

## 11. Error Handling

Errors are handled at multiple levels:

1. **Tool invocation**: deterministic errors fail fast; transient errors retry up to 3 times; cancellation propagates immediately.
2. **Node execution**: `wrapNode` retries failed nodes up to `AGENT_MAX_NODE_ATTEMPTS`; cancellation is not retried.
3. **Graph execution**: unhandled exceptions bubble to `AgentService.stream`, which distinguishes user cancellation from job timeout.
4. **Job processing**: `AgentProcessor` enforces a 30-minute job timeout via `AbortController`; retries the job via BullMQ and resumes from the latest checkpoint.
5. **Dead-letter**: after BullMQ attempts are exhausted, the worker logs `[dlq] agent job ... dead-lettered`.
6. **Checkpoint write failures**: `AgentPersistenceService.put` logs the error but continues in-memory, so the run can finish but is not resumable from that checkpoint.
7. **Pre-flight guardrails**: forbidden shell patterns and path patterns are rejected deterministically before the executor runs.
8. **Path traversal**: all file tools use `normalizeFilePath` to reject `..`, absolute paths, and escaping segments.

---

## 12. Streaming

The frontend receives a stream of `AgentEvent` objects over SSE. Event types emitted:

| Event | Source | Purpose |
|-------|--------|---------|
| `status` | Every node | Current stage and human-readable message. |
| `token` | LLM nodes | Streaming LLM tokens. |
| `todos_update` | Tool loop / nodes | Current task list with statuses. |
| `file_start` | Executor | Announces a file about to be written. |
| `file_update` | File tools / template_selector | File path, status, size, line count. |
| `tool_start` | Tool executor | Tool execution start. |
| `tool_progress` | Tool loop / finalize | Long-running tool progress. |
| `command_delta` | `run_command` | Command stdout/stderr chunks. |
| `review` | Reviewer | Pass/fail, issues, suggestions. |
| `review_max_reached` | `AgentService` | Human-in-the-loop trigger. |
| `preview` | Finalize | Final preview URL. |
| `snapshot` | `AgentService` | Pre-generation sandbox snapshot ID. |
| `done` | `AgentService` | Workflow completion. |
| `error` | `AgentService` / processor | Cancellation or exhausted failure. |

Events are published to `agent:job:{jobId}:events` Redis channel and consumed by the SSE subscriber. Job IDs are persisted in `sessionStorage` on the frontend so a refresh can re-attach.

---

## 13. Human in the Loop

There is **no LangGraph interrupt node** (`interrupt_before` / `interrupt_after`) in the graph. The human-in-the-loop interaction is implemented as follows:

1. After `reviewer` fails and `reviewRetryCount >= MAX_REVIEW_RETRIES`, `AgentService.stream` emits a `review_max_reached` event containing the remaining `issues` and `todos`.
2. The frontend presents this to the user.
3. If the user chooses to continue, the frontend re-enqueues the job with `resumeReview` populated.
4. The new run starts with `workflow = 'review_fix'`, which bypasses `analyzer`/`planner` and goes directly to `executor` with the unresolved issues and reviewer todos.

---

## 14. Configuration

All environment variables are defined in `backend/src/config/env.ts` and read from `.env` / Docker Compose.

### 14.1 AI gateway & agent behavior

| Variable | Default | Purpose |
|----------|---------|---------|
| `AI_ALLOWED_MODELS` | `kimi-k2.5,qwen-max` | Comma-separated model allowlist. |
| `AI_DEFAULT_MODEL` | `qwen-max` | Fallback when no role model is configured. |
| `AI_MODEL_REASONING` | `kimi-k2.5` | Primary model for reasoning nodes. |
| `AI_MODEL_CODE` | `kimi-k2.5` | Primary model for code nodes. |
| `AI_MODEL_REVIEW` | `kimi-k2.5` | Primary model for review nodes. |
| `AI_MODEL_FAST` | `qwen-max` | Primary model for fast nodes. |
| `AI_TEMP_REASONING` | `0.3` | Temperature for reasoning nodes. |
| `AI_TEMP_CODE` | `0.3` | Temperature for code nodes. |
| `AI_TEMP_REVIEW` | `0.2` | Temperature for review nodes. |
| `AI_TEMP_FAST` | `0.7` | Temperature for fast nodes. |
| `AI_MAX_TOKENS` | `undefined` | Optional max response tokens. |
| `AI_STREAM_IDLE_TIMEOUT_MS` | `120000` | Abort streaming if no SSE chunk arrives. |
| `AI_STREAM_TOTAL_TIMEOUT_MS` | `1200000` | Hard ceiling per streaming call. |
| `AGENT_JOB_TIMEOUT_MS` | `1800000` | Hard ceiling per BullMQ job. |
| `AGENT_MAX_NODE_ATTEMPTS` | `3` | Retries per failed graph node. |
| `AGENT_RECURSION_LIMIT` | `50` | LangGraph `recursionLimit`. |
| `AGENT_WORKER_CONCURRENCY` | `4` | BullMQ worker concurrency. |
| `AGENT_MAX_CONCURRENT_GENERATIONS` | `2` | Per-user active generation cap. |
| `AGENT_MAX_ENQUEUES_PER_MINUTE` | `10` | Per-user enqueue rate limit. |
| `AGENT_TOOL_RESULT_MAX_CHARS` | `20000` | Truncate tool results fed back to the LLM. |

### 14.2 Infrastructure

| Variable | Default | Purpose |
|----------|---------|---------|
| `REDIS_URL` | required | Redis connection string. |
| `SUPABASE_URL` | required | Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | required | Supabase admin client. |
| `E2B_API_KEY` | required | E2B API key. |
| `SANDBOX_LIVENESS_GRACE_MS` | `900000` | Sandbox renewal grace window (15 min). |

### 14.3 Optional features

| Variable | Default | Purpose |
|----------|---------|---------|
| `CONTEXT7_API_KEY` | `undefined` | Optional Context7 API key for docs MCP. |
| `MCP_DOCS_ENABLED` | `true` | Enable docs MCP tools. |
| `MCP_DOCS_CACHE_TTL_SECONDS` | `3600` | Docs cache TTL. |
| `GITHUB_TOKEN` | `undefined` | Template repository access. |
| `PADDLE_API_KEY` | `undefined` | Paddle billing (optional). |
| `VERCEL_TOKEN` | `undefined` | Vercel deploy (optional). |
| `COOLIFY_URL` / `COOLIFY_TOKEN` | `undefined` | Coolify deploy (optional). |

---

## Appendix: File index

| File | Responsibility |
|------|----------------|
| `backend/src/modules/agent/graph.ts` | StateGraph definition, routing, `wrapNode` retry logic. |
| `backend/src/modules/agent/state.ts` | AgentState schema and constants. |
| `backend/src/modules/agent/agent.service.ts` | Graph invocation, streaming, checkpoint resume, snapshot, event emission. |
| `backend/src/modules/agent/agent.processor.ts` | BullMQ worker, job timeout, cancellation, failure handling. |
| `backend/src/modules/agent/nodes/*.ts` | All graph node implementations. |
| `backend/src/modules/agent/tools/*.ts` | Tool loop, executor, definitions, sandbox provider, file manifest. |
| `backend/src/modules/agent/tools/implementations/*.ts` | Individual tool implementations. |
| `backend/src/modules/agent/services/*.ts` | Model resolver, prompt loader, persistence, template, MCP. |
| `backend/src/lib/ai-gateway.service.ts` | LLM streaming and failover. |
| `backend/src/lib/e2b.service.ts` | Sandbox lifecycle and file/command operations. |
| `backend/src/lib/redis.service.ts` | Redis client management. |
| `backend/src/lib/sandbox-state.service.ts` | Redis-backed sandbox metadata, liveness, chain, renewal locks. |
| `backend/src/modules/job-queue/agent-job.service.ts` | BullMQ queue, sessions, cancellation, event pub/sub. |
| `backend/src/common/guards/rate-limit.service.ts` | Per-user concurrency and enqueue rate limits. |
| `backend/src/config/env.ts` | Environment variable schema and defaults. |
| `backend/src/prompts/*.md` | System prompts for each node. |
| `backend/prisma/schema.prisma` | Database schema (checkpoints, memories, generations, users, projects, files). |
