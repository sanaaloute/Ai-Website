import { AgentState } from '../state';

/**
 * Context trimming for token control. Two entry points:
 *
 * - `trimStateForPrompt(state)` — returns a trimmed COPY of the agent state
 *   for prompt construction. wrapNode hands this copy to every node, so
 *   trimming applies uniformly (including nodes owned elsewhere) without
 *   editing each node. The canonical state channels are never mutated:
 *   file_state_tracker, checkpoints, and persistence keep full fidelity.
 *
 * - `trimToolLoopMessages(messages)` — trims a tool-loop conversation IN
 *   PLACE (those arrays are per-node locals, not canonical state). Tool
 *   results are the "command logs" of this pipeline: each loop iteration
 *   re-sends every previous tool output, so stale outputs get cheaper the
 *   older they are. Messages are never REMOVED — the OpenAI API requires
 *   every assistant `tool_calls` entry to be paired with its `tool` message —
 *   ancient outputs are replaced with a stub instead.
 *
 * Env knobs (parsed per call, matching graph.ts's per-call env() style):
 *   AGENT_CONTEXT_FILE_HEAD_LINES         (default 40)
 *   AGENT_CONTEXT_MAX_COMMAND_LOGS        (default 10)
 *   AGENT_CONTEXT_STALE_COMMAND_LOG_CHARS (default 4000)
 *   AGENT_CONTEXT_MAX_CHAT_MESSAGES       (default 20)
 */

function fileHeadLines(): number {
  return parseInt(process.env.AGENT_CONTEXT_FILE_HEAD_LINES ?? '40', 10);
}

function maxCommandLogs(): number {
  return parseInt(process.env.AGENT_CONTEXT_MAX_COMMAND_LOGS ?? '10', 10);
}

function staleCommandLogChars(): number {
  return parseInt(process.env.AGENT_CONTEXT_STALE_COMMAND_LOG_CHARS ?? '4000', 10);
}

function maxChatMessages(): number {
  return parseInt(process.env.AGENT_CONTEXT_MAX_CHAT_MESSAGES ?? '20', 10);
}

function headLines(content: string, lines: number): string {
  const split = content.split('\n');
  if (split.length <= lines) return content;
  return `${split.slice(0, lines).join('\n')}\n… [${split.length - lines} more lines omitted to control token usage]`;
}

/**
 * Trimmed copy of state for prompt construction. Trimmed fields:
 *
 * - chatHistory / messages: keep only the last AGENT_CONTEXT_MAX_CHAT_MESSAGES.
 *   Safe: no node returns these channels as a copy of its input (they only
 *   ever append fresh entries), so the canonical history stays intact.
 * - filesWritten[].content: full content is kept only for "hot" files — the
 *   current file plan (planNewFiles), analyzer-flagged relevantFiles, and
 *   bugAffectedFiles. Other files degrade to path + first N lines. No prompt
 *   consumer reads `.content` today (executor/reviewer/tracker use path +
 *   status only), and checkpoints already strip content — this is defense in
 *   depth for the one channel that can hold entire files.
 *
 * Deliberately NOT trimmed:
 * - templateDigest: the executor's first pass is instructed to build directly
 *   from these full template files ("do NOT re-read them with tools");
 *   truncating them would produce broken builds.
 * - verificationFailures / reviewIssues / typeCheckErrors: already capped at
 *   the source (slice(-20) / slice(0, 30)) and appended to by nodes, so a
 *   trimmed copy would silently drop history when a node appends.
 * - todos: reviewer echoes `state.todos` back into the result on a pass.
 */
export function trimStateForPrompt(state: AgentState): AgentState {
  const maxChat = maxChatMessages();
  const head = fileHeadLines();

  const chatHistory = state.chatHistory;
  const messages = state.messages;
  const filesWritten = state.filesWritten;

  const chatNeedsTrim = (chatHistory?.length ?? 0) > maxChat;
  const messagesNeedTrim = (messages?.length ?? 0) > maxChat;
  const filesNeedTrim = !!filesWritten?.some(
    (fw) => typeof fw.content === 'string' && fw.content.split('\n').length > head,
  );

  // Cheap path: nothing to trim — hand the node the original reference.
  if (!chatNeedsTrim && !messagesNeedTrim && !filesNeedTrim) return state;

  const hot = new Set([
    ...(state.planNewFiles ?? []),
    ...(state.relevantFiles ?? []),
    ...(state.bugAffectedFiles ?? []),
  ]);

  return {
    ...state,
    ...(chatNeedsTrim ? { chatHistory: chatHistory!.slice(-maxChat) } : {}),
    ...(messagesNeedTrim ? { messages: messages!.slice(-maxChat) } : {}),
    ...(filesNeedTrim
      ? {
          filesWritten: filesWritten!.map((fw) =>
            typeof fw.content === 'string' && !hot.has(fw.path)
              ? { ...fw, content: headLines(fw.content, head) }
              : fw,
          ),
        }
      : {}),
  };
}

/**
 * Trim tool ("command log") messages in a tool-loop conversation, in place.
 *
 * - The latest tool result is left untouched (it is the most relevant and is
 *   already capped upstream at AGENT_TOOL_RESULT_MAX_CHARS = 20000).
 * - Older results within the last AGENT_CONTEXT_MAX_COMMAND_LOGS entries are
 *   hard-truncated to AGENT_CONTEXT_STALE_COMMAND_LOG_CHARS (default 4000).
 * - Results older than that window are replaced with a stub (see module doc
 *   for why they are not removed outright).
 */
export function trimToolLoopMessages(
  messages: Array<{ role: string; content: unknown }>,
): void {
  const toolIndexes: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === 'tool') toolIndexes.push(i);
  }
  if (toolIndexes.length < 2) return;

  const keepWindow = maxCommandLogs();
  const staleChars = staleCommandLogChars();
  const latestIdx = toolIndexes[toolIndexes.length - 1];
  // First message index still inside the "last K tool entries" window.
  const windowStart = toolIndexes[Math.max(0, toolIndexes.length - keepWindow)];

  for (const i of toolIndexes) {
    if (i === latestIdx) continue;
    const msg = messages[i];
    if (typeof msg.content !== 'string') continue;
    if (i < windowStart) {
      msg.content = '[older tool output omitted to control token usage]';
    } else if (msg.content.length > staleChars) {
      msg.content =
        `${msg.content.slice(0, staleChars)}\n… [truncated ${msg.content.length - staleChars} chars to control token usage]`;
    }
  }
}
