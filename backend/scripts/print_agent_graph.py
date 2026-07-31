#!/usr/bin/env python3
"""
Printable agent workflow graph.

Generates a high-resolution diagram of the backend LangGraph agentic workflow,
including all 22 nodes, conditional routing, retry/feedback loops, guardrails,
and long/short-term memory usage.

Requirements:
    pip install networkx matplotlib

Usage:
    python scripts/print_agent_graph.py

Outputs (in the same directory as this script):
    - agent_workflow_graph.png
    - agent_workflow_graph.pdf
    - agent_workflow_graph.svg
"""

from pathlib import Path
import matplotlib.pyplot as plt
import networkx as nx

OUTPUT_DIR = Path(__file__).parent.resolve()

# -----------------------------------------------------------------------------
# 1. Build the graph
# -----------------------------------------------------------------------------
G = nx.DiGraph()

# All 22 agentic units
nodes = {
    # Entry / orchestration
    "START": {"cat": "entry", "label": "START"},
    "coordinator": {"cat": "entry", "label": "coordinator\n(status msg)"},
    # Analysis
    "analyzer": {"cat": "analysis", "label": "analyzer\n(intent, scope,\nmemory load)"},
    # Planning / design
    "designer": {"cat": "planning", "label": "designer\n(DesignSpec)"},
    "component_selector": {"cat": "planning", "label": "component_selector\n(shadcn list)"},
    "template_selector": {"cat": "planning", "label": "template_selector\n(copy template,\ntemplateDigest)"},
    "database_initializer": {"cat": "planning", "label": "database_initializer\n(PocketBase)"},
    "planner": {"cat": "planning", "label": "planner\n(plan + todos)"},
    "pre_flight_validator": {"cat": "planning", "label": "pre_flight_validator\n(plan guardrails)"},
    # Execution
    "executor": {"cat": "execution", "label": "executor\n(code tool loop)"},
    "file_state_tracker": {"cat": "execution", "label": "file_state_tracker\n(manifest)"},
    "type_checker": {"cat": "execution", "label": "type_checker\n(tsc --noEmit)"},
    # Review / debug
    "reviewer": {"cat": "review", "label": "reviewer\n(reviewPassed,\nreviewTodos)"},
    "debugger": {"cat": "review", "label": "debugger\n(fix review issues\n/ user bug)"},
    # Verification (QA)
    "verification": {"cat": "verification", "label": "verification\n(parallel QA)"},
    "visual_qa": {"cat": "verification", "label": "visual_qa\n(screenshots)"},
    "functional_qa": {"cat": "verification", "label": "functional_qa\n(images + nav)"},
    "a11y_reviewer": {"cat": "verification", "label": "a11y_reviewer\n(axe-core)"},
    "e2e_test_generator": {"cat": "verification", "label": "e2e_test_generator\n(LLM tests)"},
    "security_reviewer": {"cat": "verification", "label": "security_reviewer\n(regex scan)"},
    # Finalization
    "answer_generator": {"cat": "finalization", "label": "answer_generator\n(chat answer)"},
    "increment_retry": {"cat": "finalization", "label": "increment_retry\n(retryCount++)"},
    "finalize": {"cat": "finalization", "label": "finalize\n(npm install,\npreview, summary)"},
    "END": {"cat": "end", "label": "END"},
    # Memory / context (auxiliary)
    "memory": {"cat": "memory", "label": "Long / Short-term Memory\n• generation_summary (Supabase)\n• templateDigest\n• previousFilesWritten (cap 50)\n• verificationFailures (cap 20)\n• checkpoint state"},
}

for name, attrs in nodes.items():
    G.add_node(name, **attrs)

# Edges: (src, dst, label, style, color)
edges = [
    # Static / linear
    ("START", "coordinator", "", "solid", "black"),
    ("coordinator", "analyzer", "", "solid", "black"),
    ("template_selector", "database_initializer", "", "solid", "black"),
    ("executor", "file_state_tracker", "", "solid", "black"),
    ("answer_generator", "finalize", "", "solid", "black"),
    ("finalize", "END", "", "solid", "black"),
    ("increment_retry", "executor", "", "solid", "black"),

    # Conditional routing from analyzer
    ("analyzer", "designer", "new_app", "dashed", "#0066cc"),
    ("analyzer", "database_initializer", "db edit", "dashed", "#0066cc"),
    ("analyzer", "executor", "surgical edit / review_fix", "dashed", "#0066cc"),
    ("analyzer", "debugger", "debug", "dashed", "#0066cc"),
    ("analyzer", "answer_generator", "chat", "dashed", "#0066cc"),
    ("analyzer", "finalize", "needs clarification", "dashed", "#0066cc"),

    # Design chain
    ("designer", "component_selector", "", "solid", "black"),
    ("component_selector", "template_selector", "", "solid", "black"),

    # Database init routing
    ("database_initializer", "planner", "new_app", "dashed", "#0066cc"),
    ("database_initializer", "executor", "edit", "dashed", "#0066cc"),

    # Plan chain
    ("planner", "pre_flight_validator", "", "solid", "black"),
    ("pre_flight_validator", "executor", "", "solid", "black"),

    # Execution loop
    ("file_state_tracker", "type_checker", "all done", "dashed", "#0066cc"),
    ("file_state_tracker", "executor", "not done\n(loop ≤ 3)", "dashed", "#cc6600"),
    ("file_state_tracker", "reviewer", "error / loop cap", "dashed", "#cc0000"),
    ("type_checker", "reviewer", "passed", "dashed", "#0066cc"),
    ("type_checker", "executor", "failed", "dashed", "#cc6600"),

    # Review loop
    ("reviewer", "verification", "passed", "dashed", "#0066cc"),
    ("reviewer", "debugger", "failed\n(retry ≤ 3)", "dashed", "#cc6600"),
    ("reviewer", "finalize", "max retries", "dashed", "#cc0000"),
    ("debugger", "reviewer", "", "solid", "#cc6600"),

    # Verification and QA substages
    ("verification", "visual_qa", "", "solid", "#6600cc"),
    ("verification", "functional_qa", "", "solid", "#6600cc"),
    ("verification", "a11y_reviewer", "", "solid", "#6600cc"),
    ("verification", "e2e_test_generator", "", "solid", "#6600cc"),
    ("verification", "security_reviewer", "", "solid", "#6600cc"),
    ("visual_qa", "verification", "", "solid", "#6600cc"),
    ("functional_qa", "verification", "", "solid", "#6600cc"),
    ("a11y_reviewer", "verification", "", "solid", "#6600cc"),
    ("e2e_test_generator", "verification", "", "solid", "#6600cc"),
    ("security_reviewer", "verification", "", "solid", "#6600cc"),

    # Verification exit
    ("verification", "finalize", "no issues / max retries", "dashed", "#0066cc"),
    ("verification", "increment_retry", "issues\n(retry ≤ 3)", "dashed", "#cc6600"),

    # Memory / context dashed links
    ("memory", "analyzer", "load", "dotted", "gray"),
    ("memory", "template_selector", "templateDigest", "dotted", "gray"),
    ("memory", "executor", "context", "dotted", "gray"),
    ("memory", "reviewer", "previous issues", "dotted", "gray"),
    ("memory", "verification", "failure history", "dotted", "gray"),
    ("memory", "answer_generator", "relevant files", "dotted", "gray"),
]

for src, dst, label, style, color in edges:
    G.add_edge(src, dst, label=label, style=style, color=color)

# -----------------------------------------------------------------------------
# 2. Layout (manual hierarchical)
# -----------------------------------------------------------------------------
pos = {
    # Entry / analysis
    "START": (0, 16),
    "coordinator": (0, 14),
    "analyzer": (0, 12),

    # Planning chain (left)
    "designer": (-8, 12),
    "component_selector": (-8, 10),
    "template_selector": (-8, 8),
    "database_initializer": (-4, 8),
    "planner": (-4, 6),
    "pre_flight_validator": (-4, 4),

    # Direct branches from analyzer
    "answer_generator": (10, 10),

    # Main executor hub
    "executor": (0, 0),

    # Execution tail
    "file_state_tracker": (0, -2),
    "type_checker": (-3, -4),

    # Review / debug
    "reviewer": (4, -4),
    "debugger": (8, -6),

    # Verification
    "verification": (4, -8),
    "visual_qa": (-4, -10),
    "functional_qa": (-2, -10),
    "a11y_reviewer": (0, -10),
    "e2e_test_generator": (2, -10),
    "security_reviewer": (4, -10),

    # Finalization
    "increment_retry": (8, -4),
    "finalize": (10, -8),
    "END": (10, -10),

    # Memory auxiliary
    "memory": (12, 2),
}

# -----------------------------------------------------------------------------
# 3. Colors and styling
# -----------------------------------------------------------------------------
category_colors = {
    "entry": "#bfdbfe",        # light blue
    "analysis": "#93c5fd",     # blue
    "planning": "#bbf7d0",     # light green
    "execution": "#fed7aa",    # light orange
    "review": "#fecaca",       # light red
    "verification": "#e9d5ff", # light purple
    "finalization": "#fde047", # yellow
    "end": "#d1d5db",          # gray
    "memory": "#f3f4f6",       # very light gray
}

node_colors = [category_colors[G.nodes[n]["cat"]] for n in G.nodes()]
node_labels = {n: G.nodes[n]["label"] for n in G.nodes()}

# -----------------------------------------------------------------------------
# 4. Draw
# -----------------------------------------------------------------------------
plt.rcParams["font.family"] = "sans-serif"
fig, ax = plt.subplots(figsize=(28, 24), dpi=150)
ax.set_facecolor("white")
fig.patch.set_facecolor("white")

# Draw nodes
nx.draw_networkx_nodes(
    G, pos,
    node_color=node_colors,
    node_size=4500,
    edgecolors="#374151",
    linewidths=1.2,
    ax=ax,
)

# Draw edges with styles
solid_edges = [(u, v) for u, v, d in G.edges(data=True) if d["style"] == "solid"]
dashed_edges = [(u, v) for u, v, d in G.edges(data=True) if d["style"] == "dashed"]
dotted_edges = [(u, v) for u, v, d in G.edges(data=True) if d["style"] == "dotted"]

edge_colors_solid = [G[u][v]["color"] for u, v in solid_edges]
edge_colors_dashed = [G[u][v]["color"] for u, v in dashed_edges]
edge_colors_dotted = [G[u][v]["color"] for u, v in dotted_edges]

nx.draw_networkx_edges(
    G, pos,
    edgelist=solid_edges,
    edge_color=edge_colors_solid,
    arrows=True,
    arrowsize=18,
    node_size=4500,
    width=1.3,
    ax=ax,
)
nx.draw_networkx_edges(
    G, pos,
    edgelist=dashed_edges,
    edge_color=edge_colors_dashed,
    arrows=True,
    arrowsize=16,
    node_size=4500,
    width=1.2,
    style="dashed",
    connectionstyle="arc3,rad=0.15",
    ax=ax,
)
# Curved loop-backs need explicit connectionstyle; separate them
loop_edges = [
    ("file_state_tracker", "executor"),
    ("type_checker", "executor"),
    ("debugger", "reviewer"),
    ("increment_retry", "executor"),
]
nx.draw_networkx_edges(
    G, pos,
    edgelist=loop_edges,
    edge_color="#cc6600",
    arrows=True,
    arrowsize=18,
    node_size=4500,
    width=1.5,
    style="dashed",
    connectionstyle="arc3,rad=0.35",
    ax=ax,
)
nx.draw_networkx_edges(
    G, pos,
    edgelist=dotted_edges,
    edge_color=edge_colors_dotted,
    arrows=True,
    arrowsize=14,
    node_size=4500,
    width=1.0,
    style="dotted",
    connectionstyle="arc3,rad=0.25",
    ax=ax,
)

# Node labels
nx.draw_networkx_labels(
    G, pos,
    labels=node_labels,
    font_size=8,
    font_weight="bold",
    ax=ax,
)

# Edge labels
edge_labels = {(u, v): d["label"] for u, v, d in G.edges(data=True) if d["label"]}
nx.draw_networkx_edge_labels(
    G, pos,
    edge_labels=edge_labels,
    font_size=7,
    font_color="#1f2937",
    bbox=dict(boxstyle="round,pad=0.15", facecolor="white", edgecolor="none", alpha=0.85),
    ax=ax,
)

# -----------------------------------------------------------------------------
# 5. Legend and annotations
# -----------------------------------------------------------------------------
legend_items = [
    ("Entry / Orchestration", category_colors["entry"]),
    ("Analysis", category_colors["analysis"]),
    ("Planning / Design", category_colors["planning"]),
    ("Execution", category_colors["execution"]),
    ("Review / Debug", category_colors["review"]),
    ("Verification (QA)", category_colors["verification"]),
    ("Finalization", category_colors["finalization"]),
    ("Memory / Context", category_colors["memory"]),
]

legend_x, legend_y = 0.82, 0.95
for i, (label, color) in enumerate(legend_items):
    ax.add_patch(plt.Rectangle((legend_x, legend_y - i * 0.035), 0.025, 0.02,
                                  transform=ax.transAxes, facecolor=color, edgecolor="#374151"))
    ax.text(legend_x + 0.035, legend_y - i * 0.035 + 0.01, label,
            transform=ax.transAxes, fontsize=9, va="center")

# Guardrails / loops / memory text box
guardrail_text = (
    "Guardrails & Limits\n"
    "─────────────────────────────\n"
    "• wrapNode retries: max 3 per node\n"
    "• Review loop: MAX_REVIEW_RETRIES = 3\n"
    "• Verification loop: MAX_VERIFICATION_RETRIES = 3\n"
    "• Executor loop cap: executorLoopCount ≥ 3\n"
    "• Tool loop: max 5–10 iterations\n"
    "• Tool calls: 3 attempts, deterministic errors fail fast\n"
    "• Pre-flight: forbidden path / shell pattern guard\n"
    "• Security reviewer: regex scan for dangerous APIs\n"
    "• Path traversal guard on all file tools\n"
    "• LangGraph recursionLimit: 50\n"
    "• Job timeout: 30 min; stream idle timeout: 2 min\n"
    "• Rate limit: 2 concurrent / 10 enqueues/min\n"
    "• Atomic sandbox snapshot before mutation\n"
    "\n"
    "Memory\n"
    "─────────────────────────────\n"
    "• Short-term: LangGraph checkpoint (Supabase)\n"
    "• Long-term: agent_memories generation_summary\n"
    "• Compressed: templateDigest, previousFilesWritten,\n"
    "  verificationFailures (cap 20), tool results (cap 20k chars)"
)

ax.text(
    0.82, 0.50, guardrail_text,
    transform=ax.transAxes,
    fontsize=8,
    verticalalignment="top",
    fontfamily="monospace",
    bbox=dict(boxstyle="round,pad=0.4", facecolor="#f9fafb", edgecolor="#d1d5db", alpha=0.95),
)

# Title and subtitle
ax.set_title(
    "AI-Website Backend LangGraph Agentic Workflow\n"
    "22 nodes • conditional routing • retry loops • guardrails • memory",
    fontsize=16, fontweight="bold", pad=20,
)

ax.axis("off")
plt.tight_layout()

# -----------------------------------------------------------------------------
# 6. Save outputs
# -----------------------------------------------------------------------------
base = OUTPUT_DIR / "agent_workflow_graph"
plt.savefig(f"{base}.png", dpi=150, bbox_inches="tight", facecolor="white")
plt.savefig(f"{base}.pdf", bbox_inches="tight", facecolor="white")
plt.savefig(f"{base}.svg", bbox_inches="tight", facecolor="white")

print(f"Graph saved to:\n  {base}.png\n  {base}.pdf\n  {base}.svg")
