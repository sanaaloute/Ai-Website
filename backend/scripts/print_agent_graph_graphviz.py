#!/usr/bin/env python3
"""
Printable agent workflow graph using Graphviz.

Generates a high-resolution diagram of the backend LangGraph agentic workflow,
including all 22 nodes, conditional routing, retry/feedback loops, guardrails,
and long/short-term memory usage.

Requirements:
    sudo apt-get install -y graphviz       # WSL/Debian/Ubuntu
    pip install graphviz

Usage:
    python scripts/print_agent_graph_graphviz.py

Outputs (in the same directory as this script):
    - agent_workflow_graphviz.png
    - agent_workflow_graphviz.pdf
    - agent_workflow_graphviz.svg
"""

from pathlib import Path
from graphviz import Digraph

OUTPUT_DIR = Path(__file__).parent.resolve()

# -----------------------------------------------------------------------------
# 1. Create the graph
# -----------------------------------------------------------------------------
dot = Digraph(
    name='AI_Website_Agent_Workflow',
    format='png',
    comment='LangGraph agentic workflow for AI-Website backend',
)

dot.attr(
    rankdir='TB',
    bgcolor='white',
    fontname='Helvetica',
    fontsize='32',
    dpi='200',
    label='AI-Website Backend LangGraph Agentic Workflow\n'
          '22 nodes • conditional routing • retry loops • guardrails • memory',
    labelloc='t',
    labeljust='c',
    margin='24',
    nodesep='0.40',
    ranksep='0.70',
    splines='true',
    overlap='false',
    pack='true',
    packmode='graph',
)

dot.attr('node', fontname='Helvetica', fontsize='20', margin='0.30,0.18', penwidth='2.8')
dot.attr('edge', fontname='Helvetica', fontsize='15', penwidth='2.5', arrowsize='1.4')

# -----------------------------------------------------------------------------
# 2. Node styles by type
# -----------------------------------------------------------------------------
def add_node(g, nid, label, ntype):
    """Add a node with the right Graphviz shape and color for its type."""
    styles = {
        'terminal':   {'shape': 'circle',      'style': 'filled', 'fillcolor': '#eceff1', 'color': '#37474f', 'width': '1.0', 'height': '1.0', 'fontsize': '18'},
        'llm':        {'shape': 'ellipse',     'style': 'filled,rounded', 'fillcolor': '#e1f5fe', 'color': '#01579b'},
        'tool':       {'shape': 'box',         'style': 'filled,rounded', 'fillcolor': '#fff3e0', 'color': '#e65100'},
        'router':     {'shape': 'diamond',     'style': 'filled', 'fillcolor': '#fff9c4', 'color': '#f57f17', 'width': '1.6', 'height': '1.2'},
        'memory':     {'shape': 'cylinder',    'style': 'filled', 'fillcolor': '#f3e5f5', 'color': '#7b1fa2'},
        'human':      {'shape': 'doublecircle','style': 'filled', 'fillcolor': '#c8e6c9', 'color': '#2e7d32', 'width': '1.0', 'height': '1.0', 'fontsize': '18'},
        'api':        {'shape': 'hexagon',     'style': 'filled', 'fillcolor': '#ffe0b2', 'color': '#ef6c00'},
    }
    g.node(nid, label, **styles.get(ntype, styles['tool']))

# -----------------------------------------------------------------------------
# 3. Add all nodes
# -----------------------------------------------------------------------------
add_node(dot, 'START', 'START', 'terminal')
add_node(dot, 'coordinator', 'coordinator\n(status msg)', 'llm')
add_node(dot, 'analyzer', 'analyzer\n(intent, scope,\nmemory load)', 'llm')
add_node(dot, 'memory', 'Long / Short-term Memory\n(checkpoints, generation_summary,\ntemplateDigest, previousFilesWritten)', 'memory')
add_node(dot, 'human', 'Human\nin the loop', 'human')

# Analyzer routing
add_node(dot, 'routeA', 'routeAfter\nAnalyzer', 'router')

# Planning chain
add_node(dot, 'designer', 'designer\n(DesignSpec)', 'llm')
add_node(dot, 'component_selector', 'component_selector\n(shadcn list)', 'llm')
add_node(dot, 'template_selector', 'template_selector\n(copy template,\ntemplateDigest)', 'tool')
add_node(dot, 'database_initializer', 'database_initializer\n(PocketBase)', 'tool')
add_node(dot, 'routeDB', 'routeAfter\nDatabaseInit', 'router')
add_node(dot, 'planner', 'planner\n(plan + todos)', 'llm')
add_node(dot, 'pre_flight_validator', 'pre_flight_validator\n(plan guardrails)', 'llm')

# Execution
add_node(dot, 'executor', 'executor\n(code tool loop)', 'llm')
add_node(dot, 'file_state_tracker', 'file_state_tracker\n(manifest)', 'tool')
add_node(dot, 'routeFST', 'routeAfter\nFileStateTracker', 'router')
add_node(dot, 'type_checker', 'type_checker\n(tsc --noEmit)', 'tool')
add_node(dot, 'routeTC', 'routeAfter\nTypeChecker', 'router')

# Review / debug
add_node(dot, 'reviewer', 'reviewer\n(reviewPassed,\nreviewTodos)', 'llm')
add_node(dot, 'routeR', 'routeAfter\nReviewer', 'router')
add_node(dot, 'debugger', 'debugger\n(fix review issues\n/ user bug)', 'llm')

# Verification
add_node(dot, 'verification', 'verification\n(parallel QA)', 'llm')
add_node(dot, 'routeV', 'routeAfter\nVerification', 'router')
add_node(dot, 'visual_qa', 'visual_qa\n(screenshots)', 'tool')
add_node(dot, 'functional_qa', 'functional_qa\n(images + nav)', 'tool')
add_node(dot, 'a11y_reviewer', 'a11y_reviewer\n(axe-core)', 'tool')
add_node(dot, 'e2e_test_generator', 'e2e_test_generator\n(LLM tests)', 'llm')
add_node(dot, 'security_reviewer', 'security_reviewer\n(regex scan)', 'tool')
add_node(dot, 'increment_retry', 'increment_retry\n(retryCount++)', 'tool')

# Finalization
add_node(dot, 'answer_generator', 'answer_generator\n(chat answer)', 'llm')
add_node(dot, 'finalize', 'finalize\n(npm install,\npreview, summary)', 'tool')
add_node(dot, 'END', 'END', 'terminal')

# External services are documented in the Mermaid architecture diagram and the legend below.

# -----------------------------------------------------------------------------
# 4. Add edges
# -----------------------------------------------------------------------------
# Static edges
dot.edge('START', 'coordinator', label='')
dot.edge('coordinator', 'analyzer', label='')
dot.edge('template_selector', 'database_initializer', label='')
dot.edge('executor', 'file_state_tracker', label='')
dot.edge('answer_generator', 'finalize', label='')
dot.edge('increment_retry', 'executor', label='retry')
dot.edge('finalize', 'END', label='')

# Memory reads (dotted)
dot.edge('memory', 'analyzer', label='load', style='dotted', arrowhead='none', color='#7b1fa2')
dot.edge('memory', 'designer', label='', style='dotted', arrowhead='none', color='#7b1fa2')
dot.edge('memory', 'component_selector', label='', style='dotted', arrowhead='none', color='#7b1fa2')
dot.edge('memory', 'template_selector', label='templateDigest', style='dotted', arrowhead='none', color='#7b1fa2')
dot.edge('memory', 'executor', label='context', style='dotted', arrowhead='none', color='#7b1fa2')
dot.edge('memory', 'reviewer', label='previous issues', style='dotted', arrowhead='none', color='#7b1fa2')
dot.edge('memory', 'verification', label='failure history', style='dotted', arrowhead='none', color='#7b1fa2')

# Analyzer routing
dot.edge('analyzer', 'routeA', label='')
dot.edge('routeA', 'answer_generator', label='chat')
dot.edge('routeA', 'finalize', label='clarification', color='#e65100')
dot.edge('routeA', 'designer', label='new_app', color='#01579b')
dot.edge('routeA', 'debugger', label='debug', color='#01579b')
dot.edge('routeA', 'database_initializer', label='db-backed edit', color='#01579b')
dot.edge('routeA', 'executor', label='surgical edit\n/ review_fix', color='#01579b')

# Design chain
dot.edge('designer', 'component_selector', label='')
dot.edge('component_selector', 'template_selector', label='')
dot.edge('template_selector', 'database_initializer', label='')

# Database init routing
dot.edge('database_initializer', 'routeDB', label='')
dot.edge('routeDB', 'planner', label='new_app')
dot.edge('routeDB', 'executor', label='edit')
dot.edge('planner', 'pre_flight_validator', label='')
dot.edge('pre_flight_validator', 'executor', label='')

# Execution loop
dot.edge('executor', 'file_state_tracker', label='')
dot.edge('file_state_tracker', 'routeFST', label='')
dot.edge('routeFST', 'type_checker', label='all done')
dot.edge('routeFST', 'executor', label='not done\n(loop ≤ 3)', style='dashed', color='#e65100', constraint='false')
dot.edge('routeFST', 'reviewer', label='error / loop cap', color='#d32f2f')

# Type checker routing
dot.edge('type_checker', 'routeTC', label='')
dot.edge('routeTC', 'reviewer', label='passed')
dot.edge('routeTC', 'executor', label='failed', style='dashed', color='#e65100', constraint='false')

# Review / debug loop
dot.edge('reviewer', 'routeR', label='')
dot.edge('routeR', 'verification', label='passed', color='#2e7d32')
dot.edge('routeR', 'debugger', label='failed\nretry ≤ 3', style='dashed', color='#e65100', constraint='false')
dot.edge('routeR', 'finalize', label='max retries', color='#d32f2f')

# Human in the loop (dashed event, not a graph edge)
dot.edge('reviewer', 'human', label='review_max\nreached', style='dashed', color='#2e7d32', arrowhead='none', dir='none', constraint='false')

# Debug loop
dot.edge('debugger', 'reviewer', label='fix & return', style='dashed', color='#e65100', constraint='false')

# Verification
dot.edge('verification', 'routeV', label='')
dot.edge('routeV', 'finalize', label='no issues', color='#2e7d32')
dot.edge('routeV', 'increment_retry', label='issues\nretry ≤ 3', style='dashed', color='#e65100')
dot.edge('routeV', 'finalize', label='max retries', color='#d32f2f')
dot.edge('increment_retry', 'executor', label='retry', style='dashed', color='#e65100', constraint='false')

# Verification QA substages (stacked vertically inside cluster to keep graph narrow)
with dot.subgraph(name='cluster_verification') as c:
    c.attr(label='Verification QA substages (parallel)', style='rounded', color='#7b1fa2', bgcolor='#faf5ff')
    c.node_attr.update(style='filled,rounded')
    c.edge('verification', 'visual_qa', color='#7b1fa2', style='dashed')
    c.edge('visual_qa', 'functional_qa', color='#7b1fa2', style='invis')
    c.edge('functional_qa', 'a11y_reviewer', color='#7b1fa2', style='invis')
    c.edge('a11y_reviewer', 'e2e_test_generator', color='#7b1fa2', style='invis')
    c.edge('e2e_test_generator', 'security_reviewer', color='#7b1fa2', style='invis')
    c.edge('security_reviewer', 'verification', color='#7b1fa2', style='dashed', arrowhead='none')

# External service relationships are shown in the Mermaid architecture diagram.

# -----------------------------------------------------------------------------
# 5. Legend / guardrails box
# -----------------------------------------------------------------------------
legend_text = (
    'Legend\\n'
    '  LLM node (ellipse)    Tool node (box)    Router (diamond)\\n'
    '  Memory (cylinder)    Human (double circle)    External API (hexagon)\\n\\n'
    'External Services\\n'
    '  LLM Providers: TokenFree / OpenAI / Groq / OpenRouter / Ollama / Kie\\n'
    '  E2B Sandbox (Vite + PocketBase)    Supabase PostgreSQL (checkpoints + memories)\\n'
    '  Context7 Docs    shadcn/ui Registry\\n\\n'
    'Guardrails & Limits\\n'
    '  Node retries: max 3 per node    Review loop: 3    Verification loop: 3\\n'
    '  Executor loop: 3    Tool attempts: 3 (deterministic fail-fast)\\n'
    '  Recursion limit: 50    Job timeout: 30 min    Stream idle/total: 2/20 min\\n'
    '  Rate limit: 2 concurrent / 10 per min    Atomic snapshot before every generation\\n\\n'
    'Memory\\n'
    '  Short-term: Redis, live Sandbox map, graph state\\n'
    '  Long-term: Supabase checkpoints, agent_memories, .agent_store snapshots'
)

dot.node('legend', legend_text, shape='box', style='rounded,filled', fillcolor='#ffffff',
         color='#37474f', fontname='Helvetica', fontsize='14', penwidth='2',
         width='8', height='3.2', fixedsize='false')

# Anchor the legend at the bottom with invisible edges so it participates in layout.
with dot.subgraph(name='cluster_legend') as legend_cluster:
    legend_cluster.attr(rank='max', style='invis', margin='0')
    legend_cluster.node('legend')

dot.edge('END', 'legend', style='invis', weight='20')
dot.edge('finalize', 'legend', style='invis', weight='20')

# -----------------------------------------------------------------------------
# 6. Render outputs
# -----------------------------------------------------------------------------
base = OUTPUT_DIR / 'agent_workflow_graphviz'

for fmt in ('png', 'pdf', 'svg'):
    try:
        dot.render(filename=str(base), cleanup=False, format=fmt)
        print(f'  {base}.{fmt}')
    except Exception as e:
        print(f'  ERROR rendering {base}.{fmt}: {e}')

source_path = base.with_suffix('.gv')
source_path.write_text(dot.source, encoding='utf-8')
# The graphviz renderer also leaves a temporary source file without extension.
no_ext_source = base.with_suffix('')
if no_ext_source.exists() and no_ext_source.is_file():
    no_ext_source.unlink()
print(f'DOT source: {source_path}')
print(f'Hint: if PDF render fails with "Permission denied", close the open PDF and delete {base}.pdf first.')
