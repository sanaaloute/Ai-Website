# AI-Website Backend API Documentation

> Base URL: `http://localhost:4000` (development default) or your production host.

## Table of Contents

- [Authentication](#authentication)
- [User & Profile](#user--profile)
- [Agent & AI](#agent--ai)
- [Sandbox](#sandbox)
- [Project](#project)
- [Billing](#billing)
- [Integrations](#integrations)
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

Get the user's profile row from Postgres plus their YengaPay subscription info.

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

---

## Agent & AI

AI endpoints use platform-supplied AI provider keys — users never provide their own keys. These endpoints only require authentication; plan-based quotas are enforced separately and return `402 Payment Required` with a `PLAN_LIMIT` payload when exceeded.

> **Note:** Per-user rate limits are documented but not yet enforced.

### `POST /api/agent-stream`

Run the LangGraph agent and stream progress events.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Rate Limit** | 10/minute |
| **Content-Type** | `application/json` |
| **Response Type** | `text/event-stream` (SSE) |

**Request Body**
```json
{
  "prompt": "Build a landing page for a SaaS product",
  "model": "qwen-max",
  "sandboxId": "sandbox-xxx",
  "chatHistory": [
    { "role": "user", "content": "..." }
  ],
  "projectId": "uuid"
}
```

**SSE Response**

The stream emits the following event names (other events may be added for debugging but should be ignored by clients if unrecognized):

| Event | Payload | Meaning |
|---|---|---|
| `status` | `{ "status": "coordinator", "message": "..." }` | Current graph node started |
| `todos_update` | `{ "todos": [...] }` | Planner/validator produced a task list |
| `file_delta` | `{ "files": [...] }` | Executor wrote files to the sandbox |
| `review` | `{ "passed": true, "issues": [], "suggestions": [] }` | Reviewer result |
| `preview` | `{ "url": "https://...e2b.dev" }` | Preview URL after finalize |
| `error` | `{ "message": "..." }` | Fatal or step error |
| `done` | `{}` | Graph finished |

Example:
```
event: status
data: {"status":"analyzer","message":"Analyzing your request..."}

event: todos_update
data: {"todos":[{"id":"1","content":"...","status":"pending"}]}

event: file_delta
data: {"files":[{"path":"src/App.tsx","status":"written"}]}

event: preview
data: {"url":"https://<sandboxId>.e2b.dev"}

event: done
data: {}
```

---

### `POST /api/chat`

Simple prompt-to-SSE chat proxy to the AI gateway.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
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
event: start
data: {"message":"Applying AI code"}

event: info
data: {"message":"Parsing response"}

event: success
data: {"path":"src/App.tsx","status":"written"}

event: complete
data: {"success":true,"appliedFiles":["src/App.tsx"]}
```

---

### `POST /api/code/component`

Generate a standalone React component.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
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
  "endAt": "2024-01-01T00:40:00Z",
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

Migrate files from an expiring sandbox to a new one.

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
event: start
data: {"packages":["framer-motion","lucide-react"]}

event: status
data: {"message":"Installing 2 packages..."}

event: success
data: {"package":"framer-motion"}

event: complete
data: {"results":[],"appliedFiles":[],"analyzerDone":true}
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

### `GET /api/download-repo`

Clone a public repo, zip it, and return the binary.

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |

**Query Params**
- `repo_url` (required): public git URL

**Response `200 OK`**
- Content-Type: `application/zip`
- Content-Disposition: `attachment; filename=repo.zip`

---

## Billing (YengaPay Mobile Money — XOF)

Platform plans are prepaid in XOF via YengaPay hosted checkout (30 days for monthly, 365 days for yearly). Activation is confirmed ONLY by the HMAC-verified webhook or server-side YengaPay status lookup — never by browser redirect alone.

### `GET /api/billing/plans`

Public plan catalog in FCFA (`currency: "XOF"`, `paymentsEnabled` indicates whether platform YengaPay keys are configured).

| Attribute | Value |
|-----------|-------|
| **Auth** | None |

### `POST /api/checkout`

Create a YengaPay hosted payment intent for a platform plan. Amounts come from server-side `PLANS` (client amounts are never trusted).

| Attribute | Value |
|-----------|-------|
| **Auth** | Required |
| **Content-Type** | `application/json` |

**Request Body**
```json
{ "plan": "basic", "interval": "month" }
```
`plan`: `"basic"` (5 000 FCFA/mois), `"standard"` (15 000 FCFA), `"pro"` (35 000 FCFA). `interval`: `"month"` or `"year"`.

**Response `201 Created`**
```json
{
  "url": "https://checkout.yengapay.com/checkout/...",
  "checkoutUrl": "https://checkout.yengapay.com/checkout/...",
  "reference": "SUB-...",
  "paymentId": "uuid",
  "amount": 5000,
  "currency": "XOF",
  "isSandbox": true,
  "status": "pending"
}
```
Errors: `402` plan gate, `503` when platform `YENGAPAY_*` credentials are not configured.

---

### `GET /api/payments/:reference/status` and `GET /api/payments/history`

Owner-scoped payment status (reconciles pending payments against YengaPay's `GET .../payment-intent/project/:projectId/intent/:id` endpoint) and payment history.

---

### `POST /api/billing/sync-checkout-session`

Verifies one payment for the current user. Accepts `{ "reference": "SUB-..." }`; with an empty body `{}` it reconciles the user's most recent pending payment (fallback when YengaPay redirects without query parameters).

---

### `POST /api/billing/cancel`

Sets `cancel_at_period_end` on the user's active subscription(s) while keeping access for the already-paid period.

---

### `POST /api/webhooks/yengapay` (alias `POST /api/payments/webhook`)

Single YengaPay webhook endpoint for both platform subscriptions and generated-site merchant orders.

| Attribute | Value |
|-----------|-------|
| **Auth** | `x-webhook-hash` = HMAC-SHA256 hex of exact raw request body |
| **Headers** | `x-webhook-hash: <hex>`, `x-yengapay-event: payment.success` (payout.* acknowledged and ignored) |

- Platform references (`SUB-…`) are verified with `YENGAPAY_WEBHOOK_SECRET`.
- Merchant order references (`CMD-BF-…`) are verified with **that merchant project's own** decrypted `webhook_secret`.
- Duplicate webhooks are idempotent; non-matching amounts go to `amount_mismatch` without activation; unknown references return `200` with `matched: false`.

---

## Site Studio, Publishing, Custom Domains & Storefront Payments

### Studio (authenticated, owner-scoped)
- `GET /api/site-builder/catalog` (public): Burkina sector presets and color palettes.
- `GET /api/site-builder/sites`: caller's Studio websites.
- `POST /api/site-builder/generate` and `POST /api/site-builder/generate/stream` (SSE): generate + immediately publish a local site; Afrikia enriches text/copy asynchronously and safely.
- `GET /api/projects/:projectId/site`, `GET /api/projects/:projectId/site/preview?path=/`
- `POST /api/projects/:projectId/site/chat`: structured AI edit (`{ "message": "…", "publish"?: true }`).
- `PATCH /api/projects/:projectId/site/content`: validated form patch.
- `POST /api/projects/:projectId/site/publish` / `POST /api/projects/:projectId/site/rollback` (`{ "version": n }`).
- `POST /api/projects/:projectId/site/slug` / `POST /api/projects/:projectId/site/assets` (`{ "dataUrl": "data:image/png;base64,…" }`).
- Domains: `GET` / `POST /api/projects/:projectId/domains`, `POST .../domains/:id/verify`, `POST .../domains/:id/primary`, `DELETE .../domains/:id`, `GET /api/site-builder/domain-availability?domain=…`.

### Merchant YengaPay keys & orders (authenticated, owner-scoped)
- `GET` / `PUT /api/projects/:projectId/payments/integration` — merchant's own YengaPay credentials (stored encrypted with AES-256-GCM; keys and webhook secrets are NEVER returned by GET).
- `POST /api/projects/:projectId/payments/integration/verify` — creates a non-paid 100 FCFA test intent and reports authoritative `isSandbox` and warnings.
- `GET /api/projects/:projectId/orders`, `PATCH .../orders/:orderId`, `POST .../orders/:orderId/simulate-sandbox` (sandbox orders only).
- `GET /api/projects/:projectId/submissions`, `PATCH .../submissions/:id`.

### Public storefront APIs (CORS `*`, no cookies, server-computed prices)
- `GET /api/public/sites/:siteKey/payment-config`
- `POST /api/public/sites/:siteKey/checkout` — body `{ items: [{ id, quantity }], customerName, customerPhone, deliveryMode, deliveryZoneIndex, deliveryAddress?, notes?, paymentMethod: "mobile_money" | "cod" | "whatsapp" }`. Prices come only from the server blueprint catalog (price tampering rejected). Returns YengaPay `checkoutUrl` or order confirmation + `whatsappUrl` and `orderStatusUrl`.
- `GET /api/public/orders/:reference/status` — public masked status (no full phone/address leak), reconciled against YengaPay when pending.
- `POST /api/public/sites/:siteKey/submissions` — booking/contact messages with honeypot filtering.

### Public site hosting
- `GET /sites/:slug` and `/sites/:slug/<path>` — published multi-page HTML with per-request `<base>` and canonical URLs.
- `GET /sites/payment-return?reference=…` and `GET /sites/order-status?reference=…` — buyer status pages polling live status.
- Any HTTP `Host` header matching an active verified `project_domains` row (or `<slug>.<DEPLOY_BASE_DOMAIN>`) serves the published site at domain root and subpaths.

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
- Redirects to GitLab OAuth URL.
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
| `402` | Payment Required | Plan limit reached (`PLAN_LIMIT` payload — e.g., monthly generations/tokens exhausted) |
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
