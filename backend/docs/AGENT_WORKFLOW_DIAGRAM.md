# Agent Workflow Execution Flow

> Auto-generated from `backend/src/modules/agent/graph.ts`, `state.ts`, and node files.
> Diagram uses Mermaid syntax. Render in any Mermaid viewer (GitHub, Notion, VS Code, mermaid.live).

```mermaid
flowchart TD
    %% ============================================================
    %% Legend / Styles
    %% ============================================================
    classDef llm fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000
    classDef tool fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000
    classDef router fill:#fff9c4,stroke:#f57f17,stroke-width:2px,color:#000
    classDef memory fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px,color:#000
    classDef human fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px,color:#000
    classDef terminal fill:#eceff1,stroke:#37474f,stroke-width:2px,color:#000
    classDef api fill:#ffe0b2,stroke:#ef6c00,stroke-width:2px,color:#000

    %% ============================================================
    %% Entry & Analysis
    %% ============================================================
    START((START))
    coordinator([coordinator])
    analyzer([analyzer])
    memory[(Memory<br/>long + short term)]

    START --> coordinator
    coordinator --> analyzer
    memory -.-> analyzer

    %% ============================================================
    %% Analyzer routing decision
    %% ============================================================
    routeA{routeAfterAnalyzer}
    analyzer --> routeA

    routeA -->|chat| answer_generator([answer_generator])
    routeA -->|needs clarification| finalize([finalize])
    routeA -->|new_app| designer([designer])
    routeA -->|debug| debugger([debugger])
    routeA -->|db-backed edit| database_initializer([database_initializer])
    routeA -->|surgical edit / review_fix| executor[[executor]]

    answer_generator --> finalize

    %% ============================================================
    %% Planning & design path (new_app)
    %% ============================================================
    designer --> component_selector([component_selector])
    component_selector --> template_selector[[template_selector]]
    template_selector --> database_initializer

    memory -.-> designer
    memory -.-> component_selector
    memory -.-> template_selector

    database_initializer --> routeDB{routeAfterDatabaseInitializer}
    routeDB -->|new_app| planner([planner])
    routeDB -->|edit| executor

    planner --> pre_flight_validator([pre_flight_validator])
    pre_flight_validator --> executor

    %% ============================================================
    %% Execution engine
    %% ============================================================
    executor --> file_state_tracker[[file_state_tracker]]
    memory -.-> executor

    file_state_tracker --> routeFST{routeAfterFileStateTracker}
    routeFST -->|all todos completed| type_checker[[type_checker]]
    routeFST -->|todos pending / loop ≤ 3| executor
    routeFST -->|error or loop cap reached| reviewer([reviewer])

    type_checker --> routeTC{routeAfterTypeChecker}
    routeTC -->|passed| reviewer
    routeTC -->|failed| executor

    %% ============================================================
    %% Review & debug loop
    %% ============================================================
    reviewer --> routeR{routeAfterReviewer}
    routeR -->|reviewPassed| verification([verification])
    routeR -->|failed, reviewRetryCount < 3| debugger
    routeR -->|max review retries| finalize

    debugger -->|return fix| reviewer
    memory -.-> reviewer

    human((Human<br/>in the loop)) -.->|review_max_reached event| reviewer

    %% ============================================================
    %% Verification QA substages
    %% ============================================================
    subgraph Verification[Verification QA substages]
        direction LR
        verification --> visual_qa[[visual_qa]]
        verification --> functional_qa[[functional_qa]]
        verification --> a11y_reviewer[[a11y_reviewer]]
        verification --> e2e_test_generator([e2e_test_generator])
        verification --> security_reviewer[[security_reviewer]]
        visual_qa --> verification
        functional_qa --> verification
        a11y_reviewer --> verification
        e2e_test_generator --> verification
        security_reviewer --> verification
    end

    verification --> routeV{routeAfterVerification}
    routeV -->|no issues| finalize
    routeV -->|issues, retryCount < 3| increment_retry[[increment_retry]]
    routeV -->|max verification retries| finalize

    increment_retry -->|retry| executor
    memory -.-> verification

    %% ============================================================
    %% Finalization
    %% ============================================================
    finalize --> END((END))

    %% ============================================================
    %% External service APIs (side view)
    %% ============================================================
    llm_api{{LLM Providers<br/>TokenFree / OpenAI / Groq<br/>OpenRouter / Ollama / Kie}} -.-> analyzer
    llm_api -.-> designer
    llm_api -.-> component_selector
    llm_api -.-> planner
    llm_api -.-> pre_flight_validator
    llm_api -.-> executor
    llm_api -.-> reviewer
    llm_api -.-> debugger
    llm_api -.-> answer_generator
    llm_api -.-> e2e_test_generator

    e2b{{E2B Sandbox}} -.-> template_selector
    e2b -.-> executor
    e2b -.-> type_checker
    e2b -.-> reviewer
    e2b -.-> verification
    e2b -.-> finalize

    supabase{{Supabase PostgreSQL}} -.-> memory

    context7{{Context7 Docs}} -.-> llm_api
    shadcn{{shadcn Registry}} -.-> template_selector

    %% ============================================================
    %% Class assignments
    %% ============================================================
    class analyzer,designer,component_selector,planner,pre_flight_validator,executor,reviewer,debugger,answer_generator,e2e_test_generator,verification llm
    class coordinator,template_selector,database_initializer,file_state_tracker,type_checker,increment_retry,visual_qa,functional_qa,a11y_reviewer,security_reviewer,finalize tool
    class routeA,routeDB,routeFST,routeTC,routeR,routeV router
    class memory memory
    class human human
    class START,END terminal
    class llm_api,e2b,supabase,context7,shadcn api
```

## Shape legend

| Shape | Meaning | Examples |
|-------|---------|----------|
| `((circle))` | Terminal / Human | `START`, `END`, `Human` |
| `([stadium])` | LLM-driven node | `analyzer`, `planner`, `executor`, `reviewer` |
| `[[subroutine]]` | Tool / deterministic node | `template_selector`, `type_checker`, `increment_retry` |
| `{rhombus}` | Router / conditional edge | `routeAfterAnalyzer`, `routeAfterReviewer` |
| `[(cylinder)]` | Memory / persistence | `Memory` |
| `{{hexagon}}` | External API / service | `E2B`, `Supabase`, `LLM Providers` |
| `-->` | Static edge |
| `-.->` | Reads / influences (e.g., memory or API access) |

## Loop summary

| Loop | Path | Budget / Limit |
|------|------|----------------|
| **Execution loop** | `executor → file_state_tracker → executor` | `executorLoopCount < 3` and not all todos completed |
| **Type-check fix loop** | `executor → file_state_tracker → type_checker → executor` | `typeCheckPassed === false` |
| **Review fix loop** | `reviewer → debugger → reviewer` | `MAX_REVIEW_RETRIES = 3` |
| **Verification fix loop** | `reviewer → verification → increment_retry → executor → … → reviewer` | `MAX_VERIFICATION_RETRIES = 3` |
