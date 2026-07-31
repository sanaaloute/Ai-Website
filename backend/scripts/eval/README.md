# Generation Eval Harness

Drives representative prompts through the live generation pipeline and scores
the output. Uses the exact same public API flow as `scripts/smoke-agent-p1.mjs`
— no special access, no live writes beyond what the API itself does.

## Run

```bash
cd backend
EVAL_ACCESS_TOKEN=<user-jwt> npm run eval
```

Useful variations:

```bash
npm run eval -- --dry-run              # print the plan, make no requests
npm run eval -- --case=landing-page    # run a single case
EVAL_BASE_URL=https://staging.example.com EVAL_ACCESS_TOKEN=... npm run eval
```

## Env vars

| Var                 | Default                          | Purpose |
|---------------------|----------------------------------|---------|
| `EVAL_BASE_URL`     | `http://localhost:4000`          | Backend base URL |
| `EVAL_ACCESS_TOKEN` | (falls back to `TOKEN`)          | User JWT, same as the smoke script |
| `EVAL_ADMIN_TOKEN`  | unset                            | Admin JWT; enables token-usage lookup via `GET /api/admin/generations` (skipped if absent or not exposed) |
| `EVAL_TIMEOUT_MS`   | `900000` (15 min)                | Per-case SSE timeout |
| `EVAL_MIN_SCORE`    | `60`                             | Aggregate pass threshold (exit 1 below it) |
| `EVAL_OUT`          | `scripts/eval/results/eval-<ts>.json` | JSON report path |

## What it does per case

1. `POST /api/create-ai-sandbox-v2` — create a sandbox
2. `POST /api/agent-sessions` — create a session with the case prompt
3. `POST /api/agent-stream` — enqueue the generation job
4. `GET /api/agent-stream/:jobId` — stream SSE until `done` / `error` / timeout
5. `GET /api/get-sandbox-files` — fetch the generated file tree + contents
6. `GET /api/admin/generations` — token usage (only with `EVAL_ADMIN_TOKEN`)
7. `POST /api/kill-sandbox` — always, in a `finally`

## Scoring (per case, 0–100)

- **Completion — 50**: the SSE stream ended with a `done` event.
- **File structure — 25**: fraction of `expect.files` entries found. A string
  entry matches by path suffix (`"src/App."` matches `src/App.tsx`); an array
  entry matches if *any* alternative matches (`["src/App.", "app/page."]`).
- **Content — 25**: fraction of `mustContain` markers (case-insensitive) found
  in the concatenated file contents. Any `mustNotContain` hit zeroes this part.

Aggregate = mean of case scores. Exit code is `1` when `aggregate < EVAL_MIN_SCORE`,
so it can gate CI. A human summary prints to stdout; the full JSON report
(breakdowns, event counts, durations, token usage) goes to `EVAL_OUT`.

## Adding a case

Append to `CASES` in `cases.mjs`:

```js
{
  id: 'my-case',
  prompt: 'Build ...',
  expect: {
    files: ['package.json', ['src/App.', 'app/page.']],
    mustContain: ['some', 'markers'],
    mustNotContain: ['lorem ipsum'],
  },
}
```

Keep expectations structural — files and content markers, never exact output.
