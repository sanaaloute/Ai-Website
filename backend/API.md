# AI-Website Backend API Documentation

> Base URL: `http://localhost:4000` (development default) or your production host.

## Table of Contents

- [Authentication](#authentication)
- [User & Profile](#user--profile)
- [Agent & AI](#agent--ai)
- [Sandbox](#sandbox)
- [PocketBase](#pocketbase)
- [Project](#project)
- [Billing](#billing)
- [Integrations](#integrations)
- [Templates](#templates)
- [MCP](#mcp)
- [Utility](#utility)
- [System](#system)
- [Common Status Codes](#common-status-codes)

---

## Authentication

Most endpoints require authentication. The backend stores session tokens in **httpOnly cookies**:

- `lc_access_token` — short-lived access token (set on sign-in/sign-up/refresh).
- `lc_refresh_token` — long-lived refresh token (set on sign-in/sign-up/refresh).

The browser sends these cookies automatically when requests use `credentials: 'include'`. For backwards compatibility, the `Authorization: Bearer <token>` header and legacy Supabase cookie names (`sb-access-token`, `supabase-auth-token`) are still accepted as fallbacks.

Endpoints marked **Auth: Optional** will attach a `user_id` when available but still work for anonymous users. Endpoints marked **Auth: Required** will return `401 Unauthorized` if no valid token is present.

### Sign in / sign up

`POST /api/auth/signin` and `POST /api/auth/signup` accept `{ email, password }` and return `{ success: true, user }`. The access/refresh tokens are returned as `httpOnly` cookies, not in the response body.

### Refresh

`POST /api/auth/refresh` reads the `lc_refresh_token` cookie and sets fresh access/refresh cookies. It also accepts a legacy `refresh_token` in the request body.

### Sign out

`POST /api/auth/signout` revokes the session server-side and clears the auth cookies.

---

## User & Profile

### `GET /api/auth/session`

Validate the current session and return the Supabase user object.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Headers** | Cookie `lc_access_token` (or `Authorization: Bearer <token>` fallback) |

**Response `200 OK`**
```json
{
  "user": {
    "id": "uuid",
    "email": "user@example.com",
    ...
  }
}
```

---

### `GET /api/profile`

Get the user's profile row from Postgres plus their Paddle subscription info.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "profile": {
    "id": "uuid",
    "email": "user@example.com",
    "full_name": "John Doe",
    "phone": null,
    "avatar_url": null,
    "subscribed": false,
    "subscription_type": null,
    "created_at": "2024-01-01T00:00:00Z",
    "updated_at": "2024-01-01T00:00:00Z"
  },
  "subscription": {
    "plan": "pro",
    "plan_label": "Pro",
    "billing_interval": "month",
    "status": "active",
    "price_id": "pri_xxx",
    "price_display": ""
  }
}
```

---

### `PATCH /api/profile`

Update profile fields (partial update).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "full_name": "Jane Doe",
  "phone": "+1234567890",
  "avatar_url": "https://example.com/avatar.png"
}
```

**Response `200 OK`**
```json
{
  "ok": true
}
```

---

### `GET /api/llm-providers`

List the available LLM providers and their models.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "ok": true,
  "providers": [
    { "id": "openai", "label": "OpenAI", "keySiteUrl": "https://platform.openai.com/api-keys", "models": ["gpt-5"] }
  ]
}
```

---

### `GET /api/provider-keys`

List the user's stored LLM provider API keys (previews only, never full keys).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "ok": true,
  "activeProvider": "openai",
  "keys": [
    { "provider": "openai", "keyPreview": "sk-...xYzA" }
  ]
}
```

---

### `PUT /api/provider-keys/:provider`

Save or update the user's API key for a provider. `provider` must be one of the ids from `GET /api/llm-providers`.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "api_key": "sk-xxxxxxxxxxxxxxxx"
}
```

**Response `200 OK`**
```json
{
  "provider": "openai",
  "ok": true,
  "keyPreview": "sk-...xYzA",
  "activeProvider": "openai",
  "validated": true,
  "validationWarning": null
}
```

The key is validated against the provider before saving; keys that are definitively rejected are not persisted (`400 Bad Request`).

---

### `DELETE /api/provider-keys/:provider`

Remove the stored API key for a provider.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "ok": true,
  "provider": "openai",
  "activeProvider": "tokenfree"
}
```

---

### `GET /api/ai-website-api-key`

Check whether the user has stored a AI-Website AI gateway API key.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "ok": true,
  "hasApiKey": true,
  "keyPreview": "sk-1...xYzA"
}
```

---

### `PUT /api/ai-website-api-key`

Save or update the user's AI-Website API key.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "api_key": "sk-xxxxxxxxxxxxxxxx"
}
```

**Response `200 OK`**
```json
{
  "ok": true,
  "hasApiKey": true,
  "keyPreview": "sk-xx...xxxx",
  "validated": true,
  "validationWarning": null
}
```

The key is validated against the AI gateway before saving. Keys the gateway
definitively rejects (401/403 on every model) are **not** persisted:

**Response `400 Bad Request`**
```json
{
  "success": false,
  "error": "Invalid API key. Please check the key and try again."
}
```

If validation cannot complete due to a transient gateway problem (5xx,
timeouts, network), the key is still saved and `validated` is `false` with
the details in `validationWarning`.

---

### `DELETE /api/ai-website-api-key`

Remove the stored API key.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "ok": true,
  "hasApiKey": false,
  "keyPreview": null
}
```

---

### `GET /api/conversation-state`

Pass-through endpoint for conversation state.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |

**Query Params**
- `state` (optional): opaque state string

**Response `200 OK`**
```json
{
  "state": "...",
  "userId": "uuid"
}
```

---

### `POST /api/conversation-state`

Update or reset conversation state.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "action": "reset",
  "state": {}
}
```

**Response `200 OK`**
```json
{
  "state": {},
  "cleared": true,
  "userId": "uuid"
}
```

---

### `DELETE /api/conversation-state`

Clear conversation state.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |

**Response `200 OK`**
```json
{
  "state": {},
  "cleared": true
}
```

---

### `POST /api/reset`

Request a Supabase Auth password reset email.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "email": "user@example.com",
  "redirectTo": "https://example.com/reset"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Password reset email sent"
}
```

### `POST /api/auth/reset-password`

Request a Supabase Auth password reset email. Same behavior as `POST /api/reset`; this is the canonical route.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "email": "user@example.com",
  "redirectTo": "https://example.com/reset"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Password reset email sent"
}
```

---

### `POST /api/auth/update-password`

Confirm a password reset from a Supabase recovery link. Exactly one grant shape must be supplied: the implicit-flow token pair from the email link's URL hash, or the PKCE `code` from its query param.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |
| **Content-Type** | `application/json` |
| **Rate Limit** | Stricter auth per-IP limit (like signin/signup) |

**Request Body**
```json
{
  "password": "new-password",
  "accessToken": "eyJ...",
  "refreshToken": "..."
}
```
or
```json
{
  "password": "new-password",
  "code": "pkce-code"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Password updated"
}
```

**Response `400 Bad Request`** — missing/short password (min 6 characters), or neither/both grant shapes supplied.

**Response `401 Unauthorized`** — expired or invalid recovery token/code.

---

## Agent & AI

Most AI endpoints require a valid `ai_website_api_key` to be stored on the user profile (see `/api/ai-website-api-key`). If missing, they return `402 Payment Required` (mapped as `AiWebsiteApiKeyException`).

Endpoints that require the AI-Website API key:

- `POST /api/chat`
- `POST /api/analyze-edit-intent`
- `POST /api/apply-ai-code-stream`
- `POST /api/code/component`
- `POST /api/code/page`
- `POST /api/design/tokens`
- `POST /api/spec/summarize`
- `POST /api/spec/ui-ux-blueprint`

`POST /api/project/file-plan` only requires authentication; it uses the gateway-wide AI key so it can be called before the user has supplied their own key.

> **Note:** Per-user rate limits are documented but not yet enforced.

### `POST /api/agent-stream`

Enqueue a LangGraph agent generation job. Progress events are streamed separately via `GET /api/agent-stream/:jobId` (see below).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **AI-Website API Key** | Required |
| **Rate Limit** | 10/minute; a per-user concurrent-generation cap returns `429` when full |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "sessionId": "session-xxx",
  "prompt": "Build a landing page for a SaaS product",
  "chatHistory": [
    { "role": "user", "content": "..." }
  ],
  "projectId": "uuid",
  "threadId": "thread-xxx",
  "resume": false,
  "idempotencyKey": "opaque-key"
}
```

Either `sessionId` (from `POST /api/agent-sessions`) or a legacy raw `prompt` (string or text/image_url parts array) is required. `resume` / `resumeReview` continue an interrupted run without consuming plan quota.

**Response `200 OK`**
```json
{
  "success": true,
  "jobId": "job-xxx",
  "status": "queued"
}
```

**SSE event stream**

`GET /api/agent-stream/:jobId` emits the following event names (other events may be added for debugging but should be ignored by clients if unrecognized):

| Event | Payload | Meaning |
|---|---|---|
| `status` | `{ "data": { "status": "analyzing", "message": "..." } }` | Current graph stage started |
| `todos_update` | `{ "data": { "todos": [...] } }` | Planner/validator produced a task list |
| `file_update` | `{ "data": { "path": "...", "status": "created|modified|deleted", "size": 123, "lineCount": 5 } }` | Executor wrote a file to the sandbox; fetch full content via `GET /api/sandbox-file` |
| `review` | `{ "data": { "passed": true, "issues": [], "suggestions": [] } }` | Reviewer result |
| `preview` | `{ "data": { "url": "https://...e2b.dev" } }` | Preview URL after finalize |
| `error` | `{ "data": { "message": "..." } }` | Fatal or step error |
| `done` | `{ "data": { "finalResponse": "...", "snapshotId": "..." } }` | Graph finished (snapshotId lets clients roll back) |

Example:
```
data: {"type":"status","data":{"status":"analyzing","message":"Analyzing your request..."}}

data: {"type":"todos_update","data":{"todos":[{"id":"1","content":"...","status":"pending"}]}}

data: {"type":"file_update","data":{"path":"src/App.tsx","status":"modified","size":1234,"lineCount":42}}

data: {"type":"preview","data":{"url":"https://5173-<sandboxId>.e2b.dev"}}

data: {"type":"done","data":{"finalResponse":"Landing page created successfully"}}
```

---

### `POST /api/agent-sessions`

Create an agent generation session (stores the prompt/template context server-side so `POST /api/agent-stream` can be called with just a `sessionId`).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "prompt": "Build a landing page for a SaaS product",
  "templateRepo": "owner/repo",
  "templatePrompt": "Use this template as a starting point",
  "projectName": "My App"
}
```

Starting from `templateRepo` requires a plan with the `templates` feature.

**Response `200 OK`**
```json
{
  "success": true,
  "sessionId": "session-xxx"
}
```

---

### `GET /api/agent-sessions/:sessionId`

Fetch an agent session owned by the current user.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "success": true,
  "session": {
    "userId": "uuid",
    "prompt": "Build a landing page for a SaaS product",
    "templateRepo": "owner/repo"
  }
}
```

**Response `404 Not Found`** — session missing or owned by another user.

---

### `GET /api/agent-stream/:jobId`

Subscribe to the progress events of a job enqueued via `POST /api/agent-stream`. Emits the SSE events documented above; completed/failed jobs are replayed immediately and the stream closes.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Response Type** | `text/event-stream` (SSE) |

**Response `404 Not Found`** — unknown job. **Response `403 Forbidden`** — job owned by another user.

---

### `GET /api/agent-jobs/active`

Return the user's non-terminal generation job for a sandbox (if any), so a refreshed frontend can re-attach to its in-flight stream.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "job": { "id": "job-xxx", "state": "active" }
}
```

`job` is `null` when no active/queued job exists.

---

### `POST /api/agent-jobs/:jobId/cancel`

Cancel a queued or running generation job and release the user's concurrent-generation slot.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "success": true,
  "cancelled": true,
  "message": "Job cancelled"
}
```

**Response `404 Not Found`** — unknown job. **Response `403 Forbidden`** — job owned by another user.

---

### `POST /api/chat`

Simple prompt-to-SSE chat proxy to the AI gateway.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **AI-Website API Key** | Required |
| **Content-Type** | `application/json` |
| **Response Type** | `text/event-stream` (SSE) |

**Request Body**
```json
{
  "provider": "ai-website",
  "prompt": "Explain React hooks",
  "model": "qwen-max"
}
```

**SSE Response**

The stream returns raw `data:` lines. Each line is a JSON object containing a content chunk. No `event:` field is used.

```
data: {"content":"React hooks are..."}

data: {"content":" functions that let you use state and other React features..."}
```

---

### `POST /api/analyze-edit-intent`

Returns a structured search plan for visual/select edits.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **AI-Website API Key** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "prompt": "Change the button color to blue",
  "manifest": {
    "files": {},
    "routes": [],
    "componentTree": {}
  },
  "model": "qwen-max"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "search_plan": {
    "edit_type": "style",
    "reasoning": "User wants to change button color",
    "search_terms": ["button", "color"],
    "regex_patterns": ["color:\s*[^;]+"],
    "file_types_to_search": [".css", ".tsx"],
    "expected_matches": 3,
    "fallback_search": "button"
  }
}
```

---

### `POST /api/apply-ai-code-stream`

Applies parsed AI output to the sandbox with streaming progress.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Rate Limit** | 10/minute |
| **Content-Type** | `application/json` |
| **Response Type** | `text/event-stream` (SSE) |

**Request Body**
```json
{
  "response": "{\"files\":[{\"path\":\"src/App.tsx\",\"content\":\"...\"}]}",
  "is_edit": false,
  "packages": ["framer-motion"],
  "sandboxId": "sandbox-xxx",
  "model": "qwen-max",
  "conversationState": {},
  "existingFiles": ["src/App.tsx"],
  "currentFiles": {}
}
```

**SSE Response**
```
data: {"type":"start","message":"Applying AI code"}

data: {"type":"step","message":"Parsing response","packages":[]}

data: {"type":"file-progress","fileName":"src/App.tsx"}

data: {"type":"file-complete","fileName":"src/App.tsx"}

data: {"type":"step","message":"Installing 1 packages","packages":["framer-motion"]}

data: {"type":"complete","completionAck":{"status":"applied","token":"<uuid>","streamVersion":1},"results":{"packagesInstalled":["framer-motion"],"packagesFailed":[],"filesCreated":["src/App.tsx"],"filesUpdated":[],"commandsExecuted":["npm install framer-motion"],"errors":[]}}
```

---

### `POST /api/code/component`

Generate a standalone React component.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **AI-Website API Key** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "section": {
    "name": "HeroSection",
    "description": "A hero section with CTA"
  },
  "tokens": {
    "primaryColor": "#3b82f6"
  }
}
```

**Response `200 OK`**
```json
{
  "code": "import React from 'react';\nexport const HeroSection = () => { ... }"
}
```

---

### `POST /api/code/page`

Generate a complete page component.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **AI-Website API Key** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "page": {
    "name": "Home",
    "route": "/"
  },
  "sections": [
    { "name": "Hero", "type": "hero" }
  ]
}
```

**Response `200 OK`**
```json
{
  "code": "export default function HomePage() { ... }"
}
```

---

### `POST /api/design/tokens`

Generate design tokens JSON from a spec.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **AI-Website API Key** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "spec": {
    "brand": "Acme",
    "vibe": "modern and clean"
  }
}
```

**Response `200 OK`**
```json
{
  "theme": "acme",
  "colors": {
    "primary": "#3b82f6",
    "secondary": "#64748b"
  },
  "radius": {},
  "shadows": {},
  "typography": {}
}
```

---

### `POST /api/spec/summarize`

Summarize a free-form prompt into a structured project spec.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **AI-Website API Key** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "prompt": "I want a portfolio website for a photographer"
}
```

**Response `200 OK`**
```json
{
  "project_type": "web_app",
  "title": "Photographer Portfolio",
  "tagline": "Showcase your best shots",
  "target_audience": "photographers",
  "core_features": ["gallery", "contact form"],
  "pages": [{"name": "Home", "route": "/"}],
  "brand_tone": "professional",
  "color_preferences": "dark and moody",
  "constraints": []
}
```

---

### `POST /api/spec/ui-ux-blueprint`

Produce a page/section blueprint from a spec.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **AI-Website API Key** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "spec": { "title": "SaaS Landing Page", "pages": 3 }
}
```

**Response `200 OK`**
```json
{
  "pages": [
    {
      "name": "Home",
      "sections": [
        { "name": "Hero", "type": "hero" },
        { "name": "Features", "type": "features" }
      ]
    }
  ]
}
```

---

### `POST /api/project/file-plan`

Build a deterministic file plan from spec + blueprint.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **AI-Website API Key** | Not required (uses gateway key) |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "spec": { "title": "Portfolio" },
  "blueprint": { "pages": [{"name": "Home"}] }
}
```

**Response `200 OK`**
```json
{
  "files": [
    { "path": "src/pages/Home.tsx", "purpose": "Main landing page" }
  ]
}
```

---

## Sandbox

All sandbox routes manage E2B code sandbox lifecycles.

### `POST /api/create-ai-sandbox-v2`

Create a new E2B sandbox and scaffold a Vite React app.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Rate Limit** | 5/minute |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "projectName": "My App",
  "skipSetup": false
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "sandboxId": "sandbox-xxx",
  "url": "https://...e2b.dev",
  "provider": "e2b",
  "createdAt": "2024-01-01T00:00:00Z",
  "endAt": "2024-01-01T01:00:00Z",
  "files": { "package.json": "..." },
  "structure": "./package.json\n./src/main.tsx",
  "fileCount": 10
}
```

---

### `POST /api/kill-sandbox`

Terminate a sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "sandboxKilled": true
}
```

---

### `POST /api/sandbox-renew`

Migrate files from an expiring sandbox to a new one. The new sandbox is created with a 1-hour TTL, dependencies are reinstalled, and the Vite dev server is started so the preview URL is ready immediately.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "oldSandboxId": "sandbox-old",
  "newSandboxId": "sandbox-new",
  "url": "https://...e2b.dev",
  "createdAt": "2024-01-01T00:00:00Z",
  "endAt": "2024-01-01T01:00:00Z",
  "filesMigrated": 15,
  "durationMs": 3200
}
```

---

### `GET /api/sandbox-status`

Fast status check for a sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "active": true,
  "healthy": true,
  "sandboxData": {
    "sandboxId": "sandbox-xxx",
    "url": "https://...e2b.dev",
    "createdAt": "...",
    "endAt": "..."
  }
}
```

---

### `GET /api/sandbox-logs`

Return dev-server process status and recent log tail.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "logs": ["vite v5.3.1 ready"],
  "status": "running"
}
```

---

### `GET /api/sandbox-snapshot`

Download the latest snapshot JSON from Supabase Storage.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `projectId` (required)
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "snapshot": {
    "projectId": "uuid",
    "sandboxId": "sandbox-xxx",
    "fileStructure": "...",
    "sandboxFiles": {}
  }
}
```

---

### `POST /api/sandbox-snapshot`

Save/upsert a snapshot to Supabase Storage.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "projectId": "uuid",
  "sandboxId": "sandbox-xxx",
  "projectName": "My App",
  "fileStructure": "...",
  "structureContent": "...",
  "sandboxFiles": {},
  "chat": [],
  "updatedAt": "2024-01-01T00:00:00Z"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "snapshot": { ... }
}
```

---

### `POST /api/sandbox-snapshot/restore`

Restore a previously saved E2B snapshot into the sandbox (rolls files back to the snapshot state).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required (sandbox ownership checked) |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "snapshotId": "snapshot-xxx"
}
```

**Response `200 OK`**
```json
{
  "success": true
}
```

---

### `POST /api/restart-preview`

Restart the dev server inside the sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Preview server restarted"
}
```

---

### `POST /api/run-command-v2`

Execute a shell command in the sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Rate Limit** | 10/minute |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "command": "ls -la"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "output": "total 32\ndrwxr-xr-x ...",
  "error": "",
  "exitCode": 0,
  "message": "Command executed successfully"
}
```

---

### `POST /api/sandbox-file`

Write (create or overwrite) a file in the sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required (sandbox ownership checked) |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "path": "src/App.tsx",
  "content": "import React..."
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "path": "src/App.tsx"
}
```

---

### `PATCH /api/sandbox-file`

Rename/move a file in the sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required (sandbox ownership checked) |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "path": "src/Old.tsx",
  "newPath": "src/New.tsx"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "oldPath": "src/Old.tsx",
  "newPath": "src/New.tsx"
}
```

---

### `DELETE /api/sandbox-file`

Delete a file from the sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required (sandbox ownership checked) |

**Query Params**
- `sandboxId` (required)
- `path` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "path": "src/App.tsx"
}
```

---

### `POST /api/install-packages-v2`

Streaming package installation via npm.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Rate Limit** | 10/minute |
| **Content-Type** | `application/json` |
| **Response Type** | `text/event-stream` (SSE) |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "packages": ["framer-motion", "lucide-react"]
}
```

**SSE Response**
```
data: {"type":"start","packages":["framer-motion","lucide-react"]}

data: {"type":"status","message":"Installing 2 packages..."}

data: {"type":"success","package":"framer-motion","exitCode":0}

data: {"type":"complete","results":[],"appliedFiles":[],"analyzerDone":true}
```

---

### `GET /api/get-sandbox-files`

Lists and reads sandbox source files.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "files": {
    "src/App.tsx": "import React..."
  },
  "structure": "./src/App.tsx\n./src/main.tsx",
  "fileCount": 5,
  "manifest": {
    "files": {},
    "routes": [],
    "componentTree": {},
    "entryPoint": "src/main.tsx",
    "styleFiles": ["src/index.css"]
  }
}
```

---

### `GET /api/get-sandbox-files-binary`

Same file listing as `GET /api/get-sandbox-files`, but every file's content is base64-encoded (safe for binary assets).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required (sandbox ownership checked) |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "files": {
    "src/logo.png": "iVBORw0KGgo..."
  },
  "fileCount": 1
}
```

---

### `POST /api/preview-health`

Probe the preview URL for HTTP health.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "previewUrl": "https://...e2b.dev",
  "timeoutMs": 5000
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "active": true,
  "reachable": true,
  "sandboxId": "sandbox-xxx",
  "previewUrl": "https://...e2b.dev",
  "statusCode": 200,
  "diagnostics": {},
  "reason": null
}
```

---

### `GET /api/get-sandbox-pocketbase-info`

Return the PocketBase preview URL and admin credentials for a sandbox that has PocketBase enabled.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "url": "https://8090-sandbox-xxx.e2b.dev",
  "adminUrl": "https://8090-sandbox-xxx.e2b.dev/_/",
  "adminEmail": "admin@...local",
  "adminPassword": "..."
}
```

If PocketBase is not running in the sandbox, `url` and credentials are `null`.

---

### `GET /api/monitor-preview-logs`

Scans sandbox logs for missing NPM imports.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "hasErrors": true,
  "errors": [
    {
      "type": "missing_import",
      "package": "framer-motion",
      "message": "Cannot find module 'framer-motion'",
      "file": ""
    }
  ]
}
```

---

### `POST /api/report-preview-error`

Client-side observability endpoint for preview errors.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "error": "Module not found",
  "file": "src/App.tsx",
  "type": "missing_import",
  "sandboxId": "sandbox-xxx"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "error": {
    "type": "missing_import",
    "message": "Module not found",
    "file": "src/App.tsx",
    "timestamp": "2024-01-01T00:00:00Z"
  }
}
```

---

### `GET /api/check-preview-errors`

Legacy no-op endpoint.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

**Response `200 OK`**
```json
{
  "success": true,
  "hasErrors": false,
  "errors": [],
  "storage": "none"
}
```

---

### `POST /api/preview-inline-text`

Apply a single-line text replacement inside a sandbox file.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "relativePath": "src/App.tsx",
  "lineNumber": 12,
  "oldText": "bg-red-500",
  "newText": "bg-blue-500",
  "context": null
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "path": "src/App.tsx"
}
```

---

### `POST /api/e2b/attach`

Reconnects to an existing E2B sandbox; creates a new one if gone.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "recovered": true,
  "sandboxData": { ... }
}
```

---

### `POST /api/e2b/clone-repo`

Clones a Git repo into `/home/user/app`.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Rate Limit** | 5/minute |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "repoUrl": "https://github.com/user/repo.git"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "files": { "package.json": "..." },
  "structure": "./package.json",
  "fileCount": 5
}
```

---

### `GET /api/e2b/sandboxes`

List E2B sandboxes for the authenticated user.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `state` (optional): filter by state
- `limit` (optional, default 25)

**Response `200 OK`**
```json
{
  "success": true,
  "sandboxes": [
    {
      "sandboxId": "sandbox-xxx",
      "templateId": "",
      "state": "running",
      "startedAt": "2024-01-01T00:00:00Z",
      "endAt": "2024-01-01T00:40:00Z",
      "metadata": {}
    }
  ]
}
```

---

### `POST /api/e2b/terminate`

Kill a sandbox by ID.

| Attribute | Value |
|-----------|-------|
| **Auth** | Optional |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "sandboxKilled": true
}
```

---

## PocketBase

Endpoints for managing the PocketBase e-commerce backend template and retrieving sandbox credentials.

### `GET /api/pocketbase/template`

Return the complete PocketBase e-commerce template: schema description, frontend SDK source, and all deployment files.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "success": true,
  "schema": { "backend": "pocketbase", "collections": { ... } },
  "sdkSource": "import PocketBase from 'pocketbase'; ...",
  "files": [
    { "path": "docker-compose.yaml", "content": "..." },
    { "path": "pocketbase/Dockerfile", "content": "..." }
  ],
  "fileCount": 7
}
```

---

### `POST /api/pocketbase/prepare-deploy`

Render the PocketBase deployment template for a specific domain.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "projectName": "my-store",
  "domain": "my-store.example.com",
  "pbSubdomainPrefix": "pb"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "frontendUrl": "https://my-store.example.com",
  "pocketbaseUrl": "https://my-store.example.com/api",
  "adminUrl": "https://my-store.example.com/admin",
  "adminEmail": "admin@my-store.example.com",
  "adminPassword": "...",
  "files": [ ... ],
  "fileCount": 7
}
```

---

### `GET /api/pocketbase/info`

Return PocketBase URL and admin credentials for a sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "url": "https://8090-sandbox-xxx.e2b.dev",
  "adminUrl": "https://8090-sandbox-xxx.e2b.dev/_/",
  "adminEmail": "admin@...local",
  "adminPassword": "..."
}
```

---

## Project

### `GET /api/projects`

List saved projects for the authenticated user.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "success": true,
  "projects": [
    {
      "projectId": "uuid",
      "projectName": "My App",
      "updatedAt": 1704067200000,
      "preview": null,
      "vercelProjectId": null,
      "vercelDomainUrl": null,
      "vercelDeployedAt": null,
      "githubRepoUrl": null
    }
  ]
}
```

---

### `DELETE /api/projects`

Delete a project, its files, generations, and storage objects.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "projectId": "uuid"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "projectId": "uuid"
}
```

---

### `PATCH /api/projects`

Rename a project.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "projectId": "uuid",
  "projectName": "New Name"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "projectId": "uuid",
  "projectName": "New Name"
}
```

---

### `POST /api/projects/save`

Durable save: writes snapshot JSON, files table, and zip artifact.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "projectId": "uuid",
  "projectName": "My App",
  "aiWebsiteProjectUuid": "uuid",
  "fileStructure": "...",
  "structureContent": "...",
  "chat": [],
  "saveReason": "manual"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "projectId": "uuid",
  "projectName": "My App",
  "savedFiles": 12,
  "storageFilesUploaded": 12,
  "zipPath": "uuid/projects/uuid/snapshot.zip",
  "zipUploaded": true,
  "dbSynced": true,
  "warnings": []
}
```

---

### `POST /api/projects/open`

Restore a saved project into a target sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "projectId": "uuid",
  "targetSandboxId": "sandbox-xxx"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "restoreSource": "storage",
  "restoredCount": 12,
  "sandboxData": { ... },
  "warnings": [],
  "snapshot": { ... }
}
```

---

### `POST /api/projects/restore-local`

Legacy fallback for local SQLite restore (not supported).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "projectId": "uuid",
  "sandboxId": "sandbox-xxx"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "projectId": "uuid",
  "sandboxId": "sandbox-xxx",
  "restoredCount": 0,
  "totalFiles": 0,
  "errors": ["Local SQLite fallback not supported in this backend"]
}
```

---

### `POST /api/create-zip`

Produce a downloadable zip of a project.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "sandboxId": "sandbox-xxx",
  "projectId": "uuid",
  "projectName": "My App"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "downloadUrl": "https://...supabase.co/.../snapshot.zip?token=...",
  "fileName": "My App.zip",
  "message": "ZIP created successfully"
}
```

---

### `POST /api/projects/:projectId/database`

Provision a managed per-project Postgres schema + role on the platform database. Idempotent; the connection string is returned only on this response.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required (project ownership checked) |

**Response `200 OK`**
```json
{
  "success": true,
  "database": {
    "schemaName": "proj_xxx",
    "roleName": "proj_xxx",
    "status": "provisioned",
    "createdAt": "2024-01-01T00:00:00Z",
    "connectionString": "postgresql://..."
  }
}
```

---

### `GET /api/projects/:projectId/database`

Status of the project's provisioned database (never includes credentials).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required (project ownership checked) |

**Response `200 OK`**
```json
{
  "success": true,
  "database": {
    "schemaName": "proj_xxx",
    "roleName": "proj_xxx",
    "status": "provisioned",
    "createdAt": "2024-01-01T00:00:00Z"
  }
}
```

**Response `404 Not Found`** — no database provisioned for this project.

---

### `DELETE /api/projects/:projectId/database`

Drop the project's database schema, role, and metadata row.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required (project ownership checked) |

**Response `200 OK`**
```json
{
  "success": true,
  "projectId": "uuid"
}
```

**Response `404 Not Found`** — no database provisioned for this project.

---

## Billing

### `GET /api/billing/plans`

Public plan catalog for the pricing UI (Paddle price IDs and live catalog prices when Paddle is configured).

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

**Response `200 OK`**
```json
{
  "ok": true,
  "trial": { "id": "trial", "label": "Trial", "priceMonthly": 0, "priceYearly": 0, "features": [], "limits": {} },
  "plans": [
    {
      "id": "basic",
      "label": "Basic",
      "priceMonthly": 10,
      "priceYearly": 100,
      "priceIdMonthly": "pri_xxx",
      "priceIdYearly": "pri_yyy",
      "features": [{ "id": "deploy", "label": "Deploy", "requiredPlan": "basic" }],
      "limits": {}
    }
  ]
}
```

---

### `GET /api/entitlements`

Return the caller's current plan, features, limits, and usage.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "ok": true,
  "plan": "pro",
  "planLabel": "Pro",
  "features": ["deploy", "custom_domain"],
  "limits": {},
  "usage": { "generations": 3, "sandboxSeconds": 3600, "projects": 2, "tokens": 12345 },
  "tokensUsedThisMonth": 12345,
  "tokenAllowance": 2000000
}
```

---

### `POST /api/checkout`

Create a Paddle Checkout transaction.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "priceId": "pri_xxx",
  "billingMode": "subscription",
  "successUrl": "https://example.com/success",
  "cancelUrl": "https://example.com/cancel"
}
```

**Response `200 OK`**
```json
{
  "url": "https://checkout.paddle.com/..."
}
```

---

### `POST /api/billing/portal`

Create a Paddle Customer Portal session.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "returnUrl": "https://example.com/settings"
}
```

**Response `200 OK`**
```json
{
  "url": "https://customer.paddle.com/..."
}
```

---

### `POST /api/billing/sync-checkout-session`

Client-side mirror of the Paddle webhook (forces sync of subscription state).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "transactionId": "txn_xxx",
  "sessionId": "txn_xxx"
}
```

**Response `200 OK`**
```json
{
  "ok": true
}
```

---

### `POST /api/paddle/webhook`

Paddle webhook handler. Called by Paddle, not the frontend (documented for completeness).

| Attribute | Value |
|-----------|-------|
| **Auth** | Paddle signature verification |
| **Headers** | `Paddle-Signature: ...` |

**Response `200 OK`**
```json
{
  "received": true
}
```

---

## Integrations

### `GET /api/github/authorize`

Redirects to GitHub OAuth.

| Attribute | Value |
|-----------|-------|
| **Auth** | None (browser redirect flow) |

**Query Params**
- `next` (optional): redirect path after callback

**Response `307 Temporary Redirect`**
- Redirects to GitHub OAuth URL.
- Sets `github_oauth_state` cookie.

---

### `GET /api/github/callback`

OAuth callback. Exchanges code for token and sets cookie.

| Attribute | Value |
|-----------|-------|
| **Auth** | None (uses state cookie) |

**Query Params**
- `code` (required)
- `state` (required)

**Response `307 Temporary Redirect`**
- Persists the GitHub tokens encrypted in the database (no token cookies are set).
- Redirects to `next` or `/`.

---

### `GET /api/github/status`

Check whether GitHub is connected.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required (session cookie) |

**Response `200 OK`**
```json
{
  "connected": true
}
```

---

### `POST /api/github/push`

Push files to GitHub.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Extra Auth** | GitHub account connected (tokens read from the encrypted DB copy) |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "repoName": "my-repo",
  "files": [
    { "path": "src/App.tsx", "content": "..." }
  ],
  "aiWebsiteProjectId": "uuid"
}
```

**Response `200 OK`**
```json
{
  "ok": true,
  "repoUrl": "https://github.com/user/my-repo",
  "uploaded": 12,
  "requestId": "uuid"
}
```

---

### `POST /api/github/disconnect`

Remove the stored GitHub tokens (encrypted DB copy and legacy cookies).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "success": true,
  "disconnected": true
}
```

---

### `GET /api/vercel/check-domain`

Check whether a custom domain is already in use.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `domain` (required)
- `projectId` (optional)

**Response `200 OK`**
```json
{
  "success": true,
  "available": true,
  "message": "Domain is available",
  "conflictProjectName": null
}
```

---

### `POST /api/vercel/deploy`

Deploy a GitHub repo to Vercel.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "repoUrl": "https://github.com/user/repo.git",
  "projectName": "My App",
  "customDomain": "myapp.com",
  "projectId": "uuid"
}
```

**Response `200 OK`**
```json
{
  "ok": true,
  "appUuid": "app-xxx",
  "deploymentUuid": "dep-xxx",
  "domainUrl": "https://myapp.com",
  "projectUrl": "https://myapp.com",
  "isUpdate": false,
  "requestId": "uuid"
}
```

---

### `POST /api/vercel/deploy`

Create (or reuse) a Vercel project linked to the GitHub repository and trigger a production deployment from its `main` branch.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "repoUrl": "https://github.com/user/repo.git",
  "projectName": "my-store",
  "customDomain": "my-store.vercel.app",
  "projectId": "uuid"
}
```

**Response `200 OK`**
```json
{
  "ok": true,
  "appUuid": "prj_xxx",
  "deploymentUuid": "dpl_xxx",
  "domainUrl": "https://my-store.vercel.app",
  "projectUrl": "https://my-store.vercel.app",
  "isUpdate": false,
  "requestId": "uuid"
}
```

---

### `GET /api/vercel/status`

Poll Vercel app + latest deployment status.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `deploymentUuid` (required)
- `appUuid` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "app": { ... },
  "latestDeployment": { ... }
}
```

---

### `GET /api/deploy/provider`

Return the active deploy provider (`vercel`, `docker`, `coolify`, or `openhost`) so the UI can adapt before the first deploy.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Response `200 OK`**
```json
{
  "success": true,
  "provider": "vercel"
}
```

---

### `POST /api/deploy/custom-domain`

Attach a custom domain to a deployed project (provider-agnostic). With the `vercel` provider this behaves like `POST /api/vercel/custom-domain`; with self-hosted providers it persists the domain and returns the DNS A-record instructions.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "projectId": "uuid",
  "domain": "app.example.com"
}
```

**Response `200 OK`** (self-hosted providers)
```json
{
  "success": true,
  "domain": "app.example.com",
  "records": [{ "type": "A", "name": "app", "value": "203.0.113.10" }],
  "misconfigured": true
}
```

---

### `POST /api/deploy/custom-domain/verify`

Verify a custom domain's DNS configuration (provider-agnostic). With the `vercel` provider this behaves like `POST /api/vercel/custom-domain/verify`; with self-hosted providers it compares the domain's A/AAAA records against the server's public IP.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "projectId": "uuid",
  "domain": "app.example.com"
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "domain": "app.example.com",
  "verified": true
}
```

---

### `POST /api/integrations/user-supabase/connect`

Write user's Supabase credentials into the generated app's `.env` file.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Query Params**
- `sandboxId` (required)

**Request Body**
```json
{
  "supabaseUrl": "https://xxxx.supabase.co",
  "supabaseAnonKey": "eyJ..."
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Connected"
}
```

---

### `GET /api/integrations/user-supabase/status`

Check whether the generated app has Supabase credentials.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "connected": true,
  "supabaseUrl": "https://xxxx.supabase.co"
}
```

---

### `POST /api/integrations/user-supabase/disconnect`

Remove Supabase credentials from the generated app's `.env` file.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `sandboxId` (required)

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Disconnected"
}
```

---

## Templates

Template marketplace API. The `GET` endpoints are public; `POST /api/templates/fetch` requires authentication.

### `GET /api/templates`

List all template categories with their templates.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

**Response `200 OK`**
```json
{
  "success": true,
  "categories": [
    { "id": "b2b-saas", "label": "B2B SaaS", "templates": [ ... ] }
  ]
}
```

---

### `GET /api/templates/:category`

Return one category's catalog.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

**Response `200 OK`**
```json
{
  "success": true,
  "catalog": { "id": "b2b-saas", "templates": [ ... ] }
}
```

**Response `404 Not Found`** — unknown category.

---

### `GET /api/templates/:category/:template`

Metadata for a single template (accepts directory name or catalog id).

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

**Response `200 OK`**
```json
{
  "success": true,
  "template": { "id": "analytics-dashboard", "name": "Analytics Dashboard", ... }
}
```

**Response `404 Not Found`** — unknown template.

---

### `POST /api/templates/fetch`

Fetch a template's files from the local catalog or GitHub, as `{ relativePath: content }` ready to be written into a project workspace or sandbox.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{
  "category": "b2b-saas",
  "template": "analytics-dashboard",
  "source": "auto"
}
```

`source` is `auto` (default), `local`, or `github`.

**Response `200 OK`**
```json
{
  "success": true,
  "category": "b2b-saas",
  "template": "analytics-dashboard",
  "source": "local",
  "fileCount": 12,
  "files": { "package.json": "..." }
}
```

---

## MCP

HTTP transport for the built-in documentation MCP server (Context7-backed doc lookups for the agent).

### `GET /api/mcp/docs/sse`

Open an MCP SSE transport session. The response stays open as an event stream; the server sends an `endpoint` event with the messages URL.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |
| **Response Type** | `text/event-stream` (SSE) |

---

### `POST /api/mcp/docs/messages`

Post a JSON-RPC message to an open MCP SSE session.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |
| **Content-Type** | `application/json` |

**Query Params**
- `sessionId` (required): session id from the SSE `endpoint` event

**Response `404 Not Found`** — unknown/expired session.

---

## Utility

### `GET /api/screenshot`

Returns a PNG screenshot of a URL via Google PageSpeed API.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

**Query Params**
- `url` (required): target URL to screenshot

**Response `200 OK`**
- Content-Type: `image/png`
- Binary PNG data

**Response `404 Not Found`**
- If screenshot cannot be generated.

---

## System

### `GET /health`

Basic health check. Returns API status and version.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

**Response `200 OK`**
```json
{
  "status": "ok",
  "version": "1.0.0"
}
```

---

### `GET /live`

Liveness probe for orchestrators (e.g., Kubernetes).

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

**Response `200 OK`**
```json
{
  "status": "ok"
}
```

---

### `GET /ready`

Readiness probe. Checks Redis connectivity.

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

**Response `200 OK`**
```json
{
  "status": "ok",
  "redis": true
}
```

**Response `503 Service Unavailable`**
```json
{
  "status": "not ready",
  "redis": false
}
```

---

## Common Status Codes

| Code | Meaning | Typical Cause |
|------|---------|---------------|
| `200` | OK | Success |
| `307` | Temporary Redirect | OAuth flows |
| `401` | Unauthorized | Missing or invalid JWT/cookie |
| `402` | Payment Required | Missing `ai_website_api_key` on AI endpoints |
| `404` | Not Found | Resource does not exist |
| `422` | Unprocessable Entity | Validation error (e.g., missing required field) |
| `429` | Too Many Requests | Rate limit exceeded |
| `500` | Internal Server Error | Unexpected server error |

---

## Notes for Frontend Developers

1. **SSE Streams**: Endpoints like `/api/agent-stream`, `/api/chat`, and `/api/apply-ai-code-stream` return `text/event-stream`. Use `EventSource` or a fetch-based SSE parser.

2. **Field Aliases**: Many request/response fields use camelCase aliases (e.g., `sandboxId`, `projectName`). The backend populates by name, so both `sandbox_id` and `sandboxId` are accepted in requests. Responses always use camelCase.

3. **Cookie Auth**: The backend sets `lc_access_token` and `lc_refresh_token` as `httpOnly` cookies. All frontend requests should use `credentials: 'include'` so the browser sends them automatically. The legacy `Authorization: Bearer <token>` header is still accepted as a fallback.

4. **File Uploads**: There is no multipart file upload endpoint. Files are sent as JSON strings in the `content` field (e.g., `/api/github/push`, `/api/projects/save`).
