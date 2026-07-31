# Agent System Architecture

> Auto-generated from the backend LangGraph project.
> This diagram shows the full stack: user → frontend → API → queue → worker → LangGraph engine → nodes → tools → external services → memory/persistence.

```mermaid
flowchart TD
    %% ============================================================
    %% User & Frontend
    %% ============================================================
    subgraph User_Layer
        U((User / Browser))
    end

    subgraph Frontend_Layer
        FE[Next.js App<br/>AgentStream UI<br/>useAgentStream hook]
    end

    U --> FE

    %% ============================================================
    %% API Layer
    %% ============================================================
    subgraph API_Layer
        AC[AgentController<br/>POST /api/agent/stream<br/>GET /api/agent-jobs/active]
        SSE[Server-Sent Events<br/>subscribeToEvents]
    end

    FE --> AC
    FE <-- SSE --> SSE

    %% ============================================================
    %% Job Queue Layer
    %% ============================================================
    subgraph Queue_Layer
        R[(Redis)]
        BQ[BullMQ Queue<br/>agent-jobs]
        RC[Redis Pub/Sub<br/>agent:job:{id}:events]
        RL[RateLimitService<br/>2 concurrent / 10 enqueue/min]
    end

    AC -->|enqueue| BQ
    BQ --> R
    AC -->|reserve slot| RL
    SSE <--|subscribe| RC
    RC --> R

    %% ============================================================
    %% Worker Layer
    %% ============================================================
    subgraph Worker_Layer
        AP[AgentProcessor<br/>WorkerHost<br/>concurrency = 4]
        ABORT[AbortController<br/>job timeout 30 min<br/>cancel poll 500 ms]
    end

    R --> AP
    AP --> ABORT

    %% ============================================================
    %% LangGraph Engine Layer
    %% ============================================================
    subgraph Graph_Layer
        SVC[AgentService]
        GS[StateGraph<br/>buildAgentGraph]
        CP[(AgentPersistenceService<br/>BaseCheckpointSaver)]
        COMP[Compiled Graph<br/>recursionLimit = 50]
    end

    AP -->|stream()| SVC
    SVC -->|compile| GS
    GS --> COMP
    COMP -->|checkpoint| CP

    %% ============================================================
    %% Node Layer (grouped by phase)
    %% ============================================================
    subgraph Node_Layer
        direction LR
        subgraph Entry
            N_COOR([coordinator])
            N_ANA([analyzer])
        end
        subgraph Planning
            N_DES([designer])
            N_CS([component_selector])
            N_TS[[template_selector]]
            N_DB[(database_initializer)]
            N_PLAN([planner])
            N_PFV([pre_flight_validator])
        end
        subgraph Execution
            N_EXEC[[executor]]
            N_FST[[file_state_tracker]]
            N_TC[[type_checker]]
        end
        subgraph Review
            N_REV([reviewer])
            N_DEBUG([debugger])
        end
        subgraph Verification
            N_VER([verification])
            N_VQA[[visual_qa]]
            N_FQA[[functional_qa]]
            N_A11Y[[a11y_reviewer]]
            N_E2E([e2e_test_generator])
            N_SEC[[security_reviewer]]
        end
        subgraph Finalization
            N_ANS([answer_generator])
            N_INC[[increment_retry]]
            N_FIN[[finalize]]
        end
    end

    COMP --> Node_Layer

    %% ============================================================
    %% Tool Layer (grouped by category)
    %% ============================================================
    subgraph Tool_Layer
        direction LR
        subgraph Filesystem
            T_RF[[read_file]]
            T_WF[[write_file]]
            T_EF[[edit_file]]
            T_SF[[search_replace]]
            T_LF[[list_files]]
            T_DF[[delete_file]]
            T_CF[[copy_file]]
            T_RNF[[rename_file]]
        end
        subgraph Search
            T_GREP[[grep]]
            T_CS[[code_search]]
            T_WS[[web_search]]
            T_WC[[web_crawl]]
        end
        subgraph Build_Package
            T_RTC[[run_type_checks]]
            T_AD[[add_dependency]]
            T_RC[[run_command]]
        end
        subgraph Preview_Log
            T_FP[[fetch_preview]]
            T_RL[[read_logs]]
        end
        subgraph Database_Integration
            T_SP[[setup_pocketbase]]
            T_ES[[execute_sql]]
            T_GSI[[get_supabase_project_info]]
            T_GTS[[get_supabase_table_schema]]
            T_AI[[add_integration]]
        end
        subgraph Project_State
            T_SP2[[save_project]]
            T_UT[[update_todos]]
            T_QM[[query_manifest]]
        end
        subgraph MCP_Docs
            T_C7R[[docs_context7_resolve_library]]
            T_C7Q[[docs_context7_query]]
            T_DOCS[[docs_* framework shortcuts]]
        end
        subgraph MCP_Shadcn
            T_SH_S[[shadcn_search]]
            T_SH_V[[shadcn_view]]
            T_SH_I[[shadcn_install]]
            T_SH_INIT[[shadcn_init]]
        end
    end

    Node_Layer --> Tool_Layer

    %% ============================================================
    %% External Services Layer
    %% ============================================================
    subgraph External_Layer
        direction LR
        LLM[LLM Providers]
        E2B[E2B Sandbox<br/>Vite + PocketBase]
        SUP[Supabase PostgreSQL]
        C7[Context7 Docs API]
        SH[shadcn/ui Registry]
        Paddle[Paddle Billing]
        Vercel[Vercel Deploy]
        GitHub[GitHub OAuth / Templates]
    end

    Tool_Layer --> External_Layer
    CP --> SUP

    LLM -->|reasoning/code/review/fast| Node_Layer

    %% ============================================================
    %% State Schema
    %% ============================================================
    subgraph State_Schema
        direction TB
        S_INPUT[Input & Identity<br/>prompt, sandboxId, projectId<br/>userId, chatHistory, aiCredentials]
        S_WORKFLOW[Workflow & Category<br/>workflow, websiteCategory, websiteType<br/>templateId, templateLoaded]
        S_INTEGRATION[Integrations<br/>needsIntegration, userPocketbaseConnected<br/>dbSchemaTemplate, templateDigest]
        S_DESIGN[Design & Database<br/>designSpec, databaseStatus, databaseReady]
        S_ORCH[Orchestration<br/>retryCount, reviewRetryCount, executorLoopCount<br/>lastVerificationStage, verificationFailures<br/>needsClarification, previewHealthy, routesSource]
        S_ANALYZE[Analyzer Output<br/>intent, scope, relevantFiles<br/>bugErrorType, bugAffectedFiles, bugRootCause]
        S_PLAN[Planner Output<br/>planSummary, planSteps, planDesign<br/>planNewFiles, todos]
        S_PREFLIGHT[Pre-flight Output<br/>planValid, planErrors, planWarnings]
        S_EXEC[Execution<br/>filesWritten, packagesInstalled<br/>packagesToInstall, packagesFailed<br/>componentsToInstall]
        S_TYPE[Type Check<br/>typeCheckPassed, typeCheckErrors]
        S_REVIEW[Review<br/>visualIssues, functionalIssues, a11yIssues<br/>e2eFailures, securityIssues<br/>reviewPassed, reviewIssues, reviewTodos]
        S_DEBUG[Debug<br/>debugFixed, debugRemainingErrors]
        S_CHAT[Chat<br/>chatAnswer]
        S_FINAL[Finalization<br/>previewUrl, summary, error]
        S_MSG[Messages reducer<br/>messages[] append]
    end

    State_Schema -->|drives| Graph_Layer
    Node_Layer -->|writes| State_Schema

    %% ============================================================
    %% Memory & Persistence
    %% ============================================================
    subgraph Memory_Persistence
        direction TB
        subgraph Short_Term_Memory
            STM_REDIS[(Redis)]
            STM_BULL[BullMQ Jobs]
            STM_CANCEL[Cancel Flags]
            STM_SESSION[Session Cache<br/>agent:session:{id}]
            STM_LIVE[Live Sandbox Objects<br/>LRU Map]
        end
        subgraph Long_Term_Memory
            LTM_CHECK[(Supabase<br/>agent_checkpoints)]
            LTM_WRITES[(Supabase<br/>agent_writes)]
            LTM_GEN[(Supabase<br/>project_generations)]
            LTM_MEM[(Supabase<br/>agent_memories)]
            LTM_STORE[(Local .agent_store JSON)]
            LTM_SANDBOX[(E2B Sandbox Files)]
        end
    end

    Graph_Layer -->|checkpoints| LTM_CHECK
    Graph_Layer -->|writes| LTM_WRITES
    Graph_Layer -->|generations| LTM_GEN
    Graph_Layer -->|memories| LTM_MEM
    AP -->|jobs| STM_BULL
    AP -->|cancel| STM_CANCEL
    AC -->|sessions| STM_SESSION
    E2B -->|filesystem| LTM_SANDBOX

    %% ============================================================
    %% LLM Models
    %% ============================================================
    subgraph LLM_Models
        direction LR
        M_REASON[reasoning<br/>kimi-k2.5<br/>temp 0.3]
        M_CODE[code<br/>kimi-k2.5<br/>temp 0.3]
        M_REVIEW[review<br/>kimi-k2.5<br/>temp 0.2]
        M_FAST[fast<br/>qwen-max<br/>temp 0.7]
    end

    LLM --> LLM_Models
    LLM_Models --> Node_Layer

    %% ============================================================
    %% Retry & Guardrails
    %% ============================================================
    subgraph Retry_Guardrails
        direction TB
        RP_WRAP[wrapNode<br/>max 3 attempts per node]
        RP_TOOL[tool-executor<br/>max 3 attempts<br/>deterministic errors fail fast]
        RP_REVIEW[review loop<br/>MAX_REVIEW_RETRIES = 3]
        RP_VER[verification loop<br/>MAX_VERIFICATION_RETRIES = 3]
        RP_EXEC[executor loop<br/>loop cap = 3]
        RP_REC[recursion limit<br/>50]
        RP_JOB[job timeout<br/>30 min]
        RP_STREAM[stream idle<br/>2 min / total 20 min]
        RP_RATE[rate limit<br/>2 concurrent / 10/min]
    end

    Retry_Guardrails -->|enforced by| Graph_Layer
    Retry_Guardrails -->|enforced by| Worker_Layer
    Retry_Guardrails -->|enforced by| Tool_Layer

    %% ============================================================
    %% Observability
    %% ============================================================
    subgraph Observability
        direction LR
        LOG[NestJS Logger<br/>per node]
        USAGE[LLM usage logs<br/>[llm-usage] node/provider/model/tokens]
        DLQ[DLQ marker<br/>[dlq] exhausted attempts]
        EVENTS[Streamed Events<br/>status, token, file_update<br/>todos_update, review, preview<br/>snapshot, done, error]
    end

    Graph_Layer --> EVENTS
    Worker_Layer --> LOG
    Worker_Layer --> DLQ
    LLM --> USAGE

    %% ============================================================
    %% Configuration (environment variables)
    %% ============================================================
    subgraph Configuration
        direction TB
        CFG_AI[AI_ALLOWED_MODELS<br/>AI_MODEL_REASONING/CODE/REVIEW/FAST<br/>AI_TEMP_* / AI_MAX_TOKENS]
        CFG_LIMITS[AGENT_RECURSION_LIMIT = 50<br/>AGENT_MAX_NODE_ATTEMPTS = 3<br/>AGENT_JOB_TIMEOUT_MS = 30 min<br/>AGENT_WORKER_CONCURRENCY = 4]
        CFG_REDIS[REDIS_URL]
        CFG_SUPA[SUPABASE_URL / SERVICE_ROLE_KEY]
        CFG_E2B[E2B_API_KEY]
        CFG_RATE[AGENT_MAX_CONCURRENT_GENERATIONS = 2<br/>AGENT_MAX_ENQUEUES_PER_MINUTE = 10]
        CFG_DOCS[CONTEXT7_API_KEY<br/>MCP_DOCS_ENABLED / CACHE_TTL]
    end

    Configuration -->|configures| LLM
    Configuration -->|configures| Graph_Layer
    Configuration -->|configures| Queue_Layer
    Configuration -->|configures| External_Layer
```

## Component summary

| Layer | Components | Responsibility |
|-------|------------|----------------|
| **User / Frontend** | Next.js, `useAgentStream`, SSE | User interaction, event rendering, job re-attachment |
| **API** | `AgentController`, `AgentJobService` | Enqueue, subscribe, sessions, active-job lookup |
| **Queue** | Redis, BullMQ, rate limiter | Durable job queue, concurrency control, cancellation pub/sub |
| **Worker** | `AgentProcessor`, `AbortController` | Job-level timeout, retry, cancellation polling |
| **LangGraph Engine** | `AgentService`, `StateGraph`, `AgentPersistenceService` | Graph execution, checkpointing, streaming, event emission |
| **Nodes** | 17 top-level + 5 QA substages | LLM agents, deterministic validators, tool loops |
| **Tools** | 23 native + MCP docs/shadcn | File, search, build, preview, database, project-state tools |
| **External Services** | E2B, Supabase, LLM providers, Context7, shadcn, Paddle, Vercel, GitHub | Runtime environment, persistence, models, docs, billing, deploy |
| **Memory** | Redis, Supabase checkpoints, local store, E2B files | Short-term operational state + long-term graph + project memory |
| **Retry / Guardrails** | `wrapNode`, `tool-executor`, routing budgets | Bounded retries, deterministic errors, rate limits, recursion cap |
| **Observability** | Logger, `[llm-usage]`, `[dlq]`, SSE events | Logging, token metrics, dead-letter detection, UX streaming |
| **Configuration** | `env.ts` + `.env` | Models, timeouts, concurrency, API keys, feature flags |
