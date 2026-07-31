#!/usr/bin/env node
/**
 * Evaluation harness for the AI generation pipeline.
 *
 * Drives each case in scripts/eval/cases.mjs against a RUNNING backend, using
 * the same public API flow as scripts/smoke-agent-p1.mjs:
 *
 *   POST /api/create-ai-sandbox-v2        -> sandboxId
 *   POST /api/agent-sessions  { prompt }  -> sessionId
 *   POST /api/agent-stream    { sessionId, sandboxId } -> jobId
 *   GET  /api/agent-stream/:jobId (SSE)   -> status/file_update/.../done|error
 *   GET  /api/get-sandbox-files?sandboxId -> { files: { path: content } }
 *   POST /api/kill-sandbox    { sandboxId }          (cleanup, always)
 *
 * Env:
 *   EVAL_BASE_URL      backend base URL          (default http://localhost:4000)
 *   EVAL_ACCESS_TOKEN  user JWT (falls back to TOKEN, like the smoke script)
 *   EVAL_ADMIN_TOKEN   optional admin JWT; enables token-usage lookup via
 *                      GET /api/admin/generations (skipped when absent)
 *   EVAL_TIMEOUT_MS    per-case timeout          (default 900000 = 15 min)
 *   EVAL_MIN_SCORE     aggregate pass threshold  (default 60)
 *   EVAL_OUT           JSON report path          (default scripts/eval/results/eval-<ts>.json)
 *
 * Flags:
 *   --dry-run     print the plan (cases + request sequence) and exit 0
 *   --case=<id>   run a single case
 *
 * Scoring per case (0-100): completion 50, file structure 25, content markers 25.
 * Exit code is 1 when the aggregate (mean) score < EVAL_MIN_SCORE.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES, findCase } from './cases.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const BASE_URL = (process.env.EVAL_BASE_URL || 'http://localhost:4000').replace(/\/+$/, '');
const TOKEN = process.env.EVAL_ACCESS_TOKEN || process.env.TOKEN || '';
const ADMIN_TOKEN = process.env.EVAL_ADMIN_TOKEN || '';
const TIMEOUT_MS = parseInt(process.env.EVAL_TIMEOUT_MS || String(15 * 60 * 1000), 10);
const MIN_SCORE = parseFloat(process.env.EVAL_MIN_SCORE || '60');
const WEIGHTS = { completion: 50, files: 25, content: 25 };

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const caseArg = args.find((a) => a.startsWith('--case='));
const caseFilter = caseArg ? caseArg.slice('--case='.length) : null;

if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node scripts/eval/run-eval.mjs [--dry-run] [--case=<id>]');
  console.log('See scripts/eval/README.md for env vars and scoring.');
  process.exit(0);
}

const selectedCases = caseFilter
  ? (() => {
      const c = findCase(caseFilter);
      if (!c) {
        console.error(`Unknown case "${caseFilter}". Available: ${CASES.map((x) => x.id).join(', ')}`);
        process.exit(2);
      }
      return [c];
    })()
  : CASES;

// ---------------------------------------------------------------------------
// HTTP helpers (mirrors smoke-agent-p1.mjs)
// ---------------------------------------------------------------------------

const HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  'Content-Type': 'application/json',
};

async function apiPost(path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`POST ${path} failed ${res.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

async function apiGet(path) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`GET ${path} failed ${res.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

function readSSE(url, onEvent, timeoutMs) {
  return new Promise((resolvePromise, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`SSE timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    fetch(`${BASE_URL}${url}`, {
      headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'text/event-stream' },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text();
          clearTimeout(timer);
          reject(new Error(`SSE ${url} failed ${res.status}: ${text}`));
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (const line of lines) {
              if (!line.startsWith('data: ')) continue;
              const payload = line.slice(6).trim();
              if (!payload) continue;
              let event;
              try {
                event = JSON.parse(payload);
              } catch {
                continue;
              }
              onEvent(event);
              if (event.type === 'done' || event.type === 'error') {
                clearTimeout(timer);
                reader.cancel();
                resolvePromise(event);
                return;
              }
            }
          }
          clearTimeout(timer);
          resolvePromise({ type: 'closed' });
        } catch (err) {
          clearTimeout(timer);
          reject(err);
        }
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

// ---------------------------------------------------------------------------
// Token usage via admin API (optional, best-effort)
// ---------------------------------------------------------------------------

async function fetchTokenUsage(sessionId, caseStartedAt) {
  if (!ADMIN_TOKEN) return { skipped: 'no EVAL_ADMIN_TOKEN' };
  try {
    const res = await fetch(
      `${BASE_URL}/api/admin/generations?limit=20&from=${encodeURIComponent(caseStartedAt)}`,
      { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } },
    );
    if (!res.ok) return { skipped: `admin API ${res.status}` };
    const body = await res.json();
    const rows = body.data || [];
    const row = rows.find((r) => r.threadId === sessionId) || rows[0];
    if (!row) return { skipped: 'no matching generation row' };
    const prompt = row.promptTokens ?? row.prompt_tokens ?? null;
    const completion = row.completionTokens ?? row.completion_tokens ?? null;
    const total = row.totalTokens ?? row.total_tokens ?? (prompt != null && completion != null ? prompt + completion : null);
    if (total == null) return { skipped: 'token fields not exposed by admin API' };
    return { promptTokens: prompt, completionTokens: completion, totalTokens: total };
  } catch (err) {
    return { skipped: `admin lookup failed: ${err.message}` };
  }
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function normalizePath(p) {
  return p.replace(/\\/g, '/').replace(/^\.?\//, '');
}

function pathMatches(filePath, pattern) {
  const n = normalizePath(filePath);
  const pat = normalizePath(pattern);
  return n === pat || n.endsWith(pat);
}

function scoreCase(caseDef, { completed, files }) {
  const paths = Object.keys(files);
  const haystack = Object.values(files)
    .map((c) => String(c))
    .join('\n')
    .toLowerCase();

  // (a) completion
  const completionScore = completed ? WEIGHTS.completion : 0;

  // (b) file structure — string entry must match; array entry = any-of
  const fileDetails = caseDef.expect.files.map((entry) => {
    const alternatives = Array.isArray(entry) ? entry : [entry];
    const hit = paths.find((p) => alternatives.some((alt) => pathMatches(p, alt))) || null;
    return { expect: entry, matched: hit };
  });
  const fileHits = fileDetails.filter((d) => d.matched).length;
  const filesScore =
    caseDef.expect.files.length === 0
      ? WEIGHTS.files
      : (fileHits / caseDef.expect.files.length) * WEIGHTS.files;

  // (c) content markers
  const containDetails = caseDef.expect.mustContain.map((m) => ({
    marker: m,
    found: haystack.includes(m.toLowerCase()),
  }));
  const forbiddenHits = caseDef.expect.mustNotContain.filter((m) =>
    haystack.includes(m.toLowerCase()),
  );
  const containHits = containDetails.filter((d) => d.found).length;
  let contentScore =
    caseDef.expect.mustContain.length === 0
      ? WEIGHTS.content
      : (containHits / caseDef.expect.mustContain.length) * WEIGHTS.content;
  if (forbiddenHits.length > 0) contentScore = 0;

  const total = Math.round(completionScore + filesScore + contentScore);
  return {
    total,
    breakdown: {
      completion: Math.round(completionScore),
      files: Math.round(filesScore),
      content: Math.round(contentScore),
    },
    fileDetails,
    containDetails,
    forbiddenHits,
  };
}

// ---------------------------------------------------------------------------
// Case runner
// ---------------------------------------------------------------------------

async function runCase(caseDef) {
  const startedAt = new Date();
  const result = {
    id: caseDef.id,
    prompt: caseDef.prompt,
    startedAt: startedAt.toISOString(),
    durationMs: null,
    finalEvent: null,
    eventCounts: {},
    fileCount: 0,
    score: null,
    tokenUsage: null,
    error: null,
  };

  let sandboxId = null;
  try {
    console.log(`\n[${caseDef.id}] Creating sandbox...`);
    const sandbox = await apiPost('/api/create-ai-sandbox-v2', {
      projectName: `eval-${caseDef.id}-${Date.now()}`,
    });
    sandboxId = sandbox.sandboxId;
    console.log(`[${caseDef.id}] Sandbox ${sandboxId}`);

    console.log(`[${caseDef.id}] Creating session...`);
    const session = await apiPost('/api/agent-sessions', { prompt: caseDef.prompt });
    const sessionId = session.sessionId;
    console.log(`[${caseDef.id}] Session ${sessionId}`);

    console.log(`[${caseDef.id}] Enqueuing job...`);
    const job = await apiPost('/api/agent-stream', { sessionId, sandboxId });
    const jobId = job.jobId;
    console.log(`[${caseDef.id}] Job ${jobId}, streaming (timeout ${TIMEOUT_MS}ms)...`);

    let finalEvent = { type: 'closed' };
    let streamError = null;
    try {
      finalEvent = await readSSE(
        `/api/agent-stream/${jobId}`,
        (event) => {
          result.eventCounts[event.type] = (result.eventCounts[event.type] || 0) + 1;
          if (['status', 'snapshot', 'preview', 'done', 'error'].includes(event.type)) {
            console.log(`[${caseDef.id}] event: ${event.type}`, JSON.stringify(event.data ?? {}).slice(0, 120));
          }
        },
        TIMEOUT_MS,
      );
    } catch (err) {
      streamError = err;
      finalEvent = { type: 'stream_error', data: err.message };
    }
    result.finalEvent = finalEvent.type;
    console.log(`[${caseDef.id}] Final event: ${finalEvent.type}`);

    // Fetch generated files regardless of outcome (partial output still scores).
    let files = {};
    try {
      const listing = await apiGet(`/api/get-sandbox-files?sandboxId=${encodeURIComponent(sandboxId)}`);
      files = listing.files || {};
    } catch (err) {
      console.log(`[${caseDef.id}] Could not fetch sandbox files: ${err.message}`);
    }
    result.fileCount = Object.keys(files).length;

    const completed = finalEvent.type === 'done';
    result.score = scoreCase(caseDef, { completed, files });
    if (streamError && !completed) {
      result.error = streamError.message;
    } else if (finalEvent.type === 'error') {
      result.error = JSON.stringify(finalEvent.data ?? {});
    }

    result.tokenUsage = await fetchTokenUsage(sessionId, startedAt.toISOString());
  } catch (err) {
    result.error = err.message;
    result.finalEvent = result.finalEvent || 'harness_error';
    result.score = scoreCase(caseDef, { completed: false, files: {} });
  } finally {
    result.durationMs = Date.now() - startedAt.getTime();
    if (sandboxId) {
      try {
        await apiPost('/api/kill-sandbox', { sandboxId });
        console.log(`[${caseDef.id}] Sandbox killed.`);
      } catch (err) {
        console.log(`[${caseDef.id}] Failed to kill sandbox: ${err.message}`);
      }
    }
  }

  const s = result.score;
  console.log(
    `[${caseDef.id}] score=${s.total} (completion=${s.breakdown.completion} files=${s.breakdown.files} content=${s.breakdown.content}) files=${result.fileCount} duration=${Math.round(result.durationMs / 1000)}s`,
  );
  return result;
}

// ---------------------------------------------------------------------------
// Dry run
// ---------------------------------------------------------------------------

function printPlan() {
  console.log('EVAL PLAN (dry run — no requests will be made)');
  console.log(`  base URL:        ${BASE_URL}`);
  console.log(`  auth:            Bearer ${TOKEN ? '<token set>' : '<NOT SET>'}${TOKEN ? '' : '  (EVAL_ACCESS_TOKEN/TOKEN)'}`);
  console.log(`  admin API:       ${ADMIN_TOKEN ? 'enabled (EVAL_ADMIN_TOKEN set)' : 'skipped (no EVAL_ADMIN_TOKEN)'}`);
  console.log(`  per-case timeout: ${TIMEOUT_MS}ms`);
  console.log(`  min score:       ${MIN_SCORE}`);
  console.log(`  cases:           ${selectedCases.length}${caseFilter ? ` (filtered by --case=${caseFilter})` : ''}`);
  console.log('');
  console.log('Per case, the harness will:');
  console.log('  1. POST /api/create-ai-sandbox-v2      (create sandbox)');
  console.log('  2. POST /api/agent-sessions            (create session with prompt)');
  console.log('  3. POST /api/agent-stream              (enqueue job)');
  console.log('  4. GET  /api/agent-stream/:jobId       (SSE until done/error/timeout)');
  console.log('  5. GET  /api/get-sandbox-files         (fetch generated files)');
  console.log('  6. GET  /api/admin/generations         (token usage, if admin token set)');
  console.log('  7. POST /api/kill-sandbox              (cleanup)');
  console.log('');
  for (const c of selectedCases) {
    console.log(`- ${c.id}`);
    console.log(`    prompt:         ${c.prompt.slice(0, 100)}${c.prompt.length > 100 ? '...' : ''}`);
    console.log(`    expect.files:   ${JSON.stringify(c.expect.files)}`);
    console.log(`    mustContain:    ${JSON.stringify(c.expect.mustContain)}`);
    console.log(`    mustNotContain: ${JSON.stringify(c.expect.mustNotContain)}`);
  }
  console.log('');
  console.log(`Scoring: completion ${WEIGHTS.completion} + files ${WEIGHTS.files} + content ${WEIGHTS.content} = 100 max per case;`);
  console.log(`aggregate = mean of case scores; exit 1 if aggregate < ${MIN_SCORE}.`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  if (dryRun) {
    printPlan();
    return;
  }
  if (!TOKEN) {
    console.error('Missing EVAL_ACCESS_TOKEN (or TOKEN) env var');
    process.exit(2);
  }

  console.log(`Running ${selectedCases.length} eval case(s) against ${BASE_URL}`);
  const results = [];
  for (const caseDef of selectedCases) {
    results.push(await runCase(caseDef));
  }

  const aggregate = Math.round(results.reduce((sum, r) => sum + r.score.total, 0) / results.length);
  const passed = aggregate >= MIN_SCORE;

  const report = {
    baseUrl: BASE_URL,
    startedAt: results[0]?.startedAt,
    aggregate,
    minScore: MIN_SCORE,
    passed,
    weights: WEIGHTS,
    cases: results,
  };

  const outPath =
    process.env.EVAL_OUT ||
    resolve(__dirname, 'results', `eval-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2));

  console.log('\n================ EVAL SUMMARY ================');
  for (const r of results) {
    const tok = r.tokenUsage?.totalTokens != null ? ` tokens=${r.tokenUsage.totalTokens}` : '';
    const err = r.error ? ` error=${r.error.slice(0, 80)}` : '';
    console.log(
      `  ${r.id.padEnd(16)} score=${String(r.score.total).padStart(3)} final=${r.finalEvent} files=${r.fileCount} duration=${Math.round(r.durationMs / 1000)}s${tok}${err}`,
    );
  }
  console.log('----------------------------------------------');
  console.log(`  AGGREGATE: ${aggregate}/100 (min ${MIN_SCORE}) -> ${passed ? 'PASS' : 'FAIL'}`);
  console.log(`  JSON report: ${outPath}`);

  process.exit(passed ? 0 : 1);
}

main().catch((err) => {
  console.error('Eval harness failed:', err.message);
  process.exit(1);
});
