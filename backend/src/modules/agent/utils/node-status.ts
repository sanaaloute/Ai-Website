/**
 * Shared mapping between LangGraph node names and the coarse progress stages
 * the frontend renders. Used in two places:
 *  - graph.ts (wrapNode) emits a `status` event when a node STARTS, so the UI
 *    advances in realtime while the node is still streaming tokens;
 *  - agent.service.ts emits a `status` event when a node COMPLETES (from the
 *    `updates` stream), carrying the node's last message.
 *
 * Every node registered in buildAgentGraph must map to a known stage — a raw
 * node name falling through to the frontend resets its progress display to
 * the first stage ("Analyzing").
 */
export function mapNodeToStatus(nodeName: string): string {
  switch (nodeName) {
    case 'coordinator':
    case 'analyzer':
      return 'analyzing';
    case 'designer':
    case 'component_selector':
    case 'template_selector':
      return 'designing';
    case 'database_initializer':
    case 'planner':
    case 'pre_flight_validator':
      return 'planning';
    case 'executor':
    case 'file_state_tracker':
    case 'type_checker':
    case 'answer_generator':
      return 'executing';
    case 'reviewer':
    case 'verification':
      return 'reviewing';
    case 'debugger':
    case 'increment_retry':
      return 'debugging';
    case 'finalize':
      return 'finalizing';
    default:
      return nodeName;
  }
}

/**
 * Human-readable label emitted when a node starts running. Drives the
 * workspace loader title/subtitle in realtime (substring-matched there).
 */
export function nodeStartMessage(nodeName: string): string {
  switch (nodeName) {
    case 'coordinator':
    case 'analyzer':
      return 'Analyzing your request...';
    case 'designer':
      return 'Creating design system spec...';
    case 'component_selector':
      return 'Selecting components...';
    case 'template_selector':
      return 'Selecting template...';
    case 'database_initializer':
      return 'Preparing database...';
    case 'planner':
      return 'Planning your app...';
    case 'pre_flight_validator':
      return 'Validating plan...';
    case 'executor':
      return 'Writing code...';
    case 'file_state_tracker':
      return 'Checking written files...';
    case 'type_checker':
      return 'Running TypeScript type checks...';
    case 'reviewer':
      return 'Reviewing code...';
    case 'verification':
      return 'Running verification suite...';
    case 'debugger':
      return 'Fixing issues...';
    case 'increment_retry':
      return 'Preparing another pass...';
    case 'answer_generator':
      return 'Answering...';
    case 'finalize':
      return 'Building preview...';
    default:
      return `Step ${nodeName}...`;
  }
}
