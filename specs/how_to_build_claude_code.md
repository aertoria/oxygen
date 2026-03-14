Here's a detailed breakdown of how Claude Code is implemented, from architecture down to tool calls and prompt design.

---

## Architecture Overview

Claude Code is built as an **agentic harness** — a Node.js CLI/daemon that wraps the Claude API and turns a language model into an autonomous coding agent. It's not "Claude with a bigger prompt"; it's a full execution system with state management, tool dispatch, and safety mechanisms layered around the model.

```
User Input
    │
    ▼
┌──────────────────────────────────────────┐
│           Claude Code CLI / App           │
│  (Node.js process, runs in your terminal) │
├──────────────────────────────────────────┤
│  Context Manager                          │
│  ┌────────────┐  ┌────────────────────┐  │
│  │ CLAUDE.md  │  │ Session History    │  │
│  │ Auto Memory│  │ (conv. + tool I/O) │  │
│  └────────────┘  └────────────────────┘  │
├──────────────────────────────────────────┤
│           Agentic Loop Engine             │
│   Gather Context → Take Action → Verify  │
├──────────────────────────────────────────┤
│             Tool Dispatcher               │
│  Read, Write, Edit, Bash, Grep, Glob,    │
│  WebSearch, WebFetch, Agent, LSP, etc.   │
├──────────────────────────────────────────┤
│        Permission + Safety Layer          │
│  Checkpoint snapshots, permission modes,  │
│  settings.json, org policies             │
└──────────────────────────────────────────┘
         │  API calls (Anthropic /v1/messages)
         ▼
┌──────────────────┐
│   Claude Model   │
│  (Sonnet / Opus) │
└──────────────────┘
```

---

## The Agentic Loop

The core engine runs three repeating phases:

**1. Gather Context** — Claude reads files, searches the codebase, runs git status, fetches docs. It builds a mental model of the relevant system.

**2. Take Action** — Claude edits files, runs commands, calls external services. Each tool invocation returns a result that flows back into the context window.

**3. Verify Results** — Claude runs tests, re-reads files, checks outputs. If verification fails, the loop repeats.

This is different from one-shot completion. Claude chains **dozens of tool calls** per task, where each result informs the next decision. The loop is interruptible — you can inject a message mid-execution and Claude will replan.

---

## Complete Tool Call Reference

These are the actual tools exposed to the model as function calls in the API:

| Tool | Permission? | What it does |
|---|---|---|
| Read | No | Read file contents |
| Write | Yes | Create or overwrite files |
| Edit | Yes | Targeted string replacement in files |
| Bash | Yes | Execute shell commands |
| Glob | No | Find files by pattern (e.g., src/**/*.ts) |
| Grep | No | Regex search across file contents |
| WebSearch | Yes | Search the web with domain filtering |
| WebFetch | Yes | Fetch a specific URL |
| Agent | No | Spawn a subagent with its own fresh context |
| TaskCreate/List/Get/Update | No | Manage a task list across a session |
| TaskOutput | No | Retrieve output from background shell or subagent |
| KillShell | No | Kill a running background bash process |
| AskUserQuestion | No | Prompt the user with multiple-choice clarification |
| ExitPlanMode | Yes | Signal plan is ready, ask user to approve execution |
| Skill | Yes | Invoke a defined skill from CLAUDE.md/skills dir |
| MCPSearch | No | Discover and load MCP tools dynamically |
| NotebookEdit | Yes | Edit Jupyter notebook cells |
| LSP | No | Language server: type errors, go-to-def, find-refs |

Tools marked "Permission Required" will prompt for user approval in default mode, or execute silently in auto-accept mode.

### How tool calls look in the API

Claude Code uses the standard Anthropic tool use API. Under the hood each loop iteration looks like:

```json
// Request to /v1/messages
{
  "model": "claude-sonnet-4-20250514",
  "tools": [
    {
      "name": "Bash",
      "description": "Run a shell command in the project environment",
      "input_schema": {
        "type": "object",
        "properties": {
          "command": { "type": "string" },
          "description": { "type": "string" }
        },
        "required": ["command"]
      }
    },
    {
      "name": "Read",
      "input_schema": {
        "type": "object",
        "properties": {
          "file_path": { "type": "string" },
          "offset": { "type": "integer" },
          "limit": { "type": "integer" }
        },
        "required": ["file_path"]
      }
    }
    // ... all other tools
  ],
  "messages": [
    { "role": "user", "content": "Fix the failing tests in src/auth/" },
    // ... conversation + tool results appended each turn
  ]
}
```

Claude returns a tool_use block, the harness executes it, appends a tool_result message, and calls the API again — this cycle repeats until Claude emits a final text response with no tool calls.

---

## Context Window Architecture

Everything that goes into a single API call:

```
┌─────────────────────────────────────┐
│ System prompt                       │  ← Anthropic-defined instructions,
│  - Role and capabilities            │    injected by the harness
│  - Tool use instructions            │
│  - Safety constraints               │
├─────────────────────────────────────┤
│ CLAUDE.md content                   │  ← Your persistent project rules
│ Auto memory (first 200 lines)       │  ← Cross-session learnings
├─────────────────────────────────────┤
│ Conversation history                │  ← All prior turns in this session
│  - User messages                    │
│  - Assistant messages               │
│  - Tool use blocks                  │
│  - Tool result blocks               │
├─────────────────────────────────────┤
│ Loaded skill descriptions           │  ← Summary-level, not full content
│ MCP tool definitions                │  ← Adds per-server overhead
└─────────────────────────────────────┘
```

As context fills, the harness auto-compacts: it drops tool outputs first, then summarizes the conversation. Persistent rules should be in CLAUDE.md, not conversation messages, because those survive compaction.

---

## Prompt Design Patterns

Claude Code's system prompt (not fully public) follows several design principles you can observe from its behavior:

**1. Agentic delegation framing** — The model is told to act as an agent that executes tasks autonomously, not a chatbot that answers questions. It's prompted to use tools to verify its own work rather than claiming results it hasn't checked.

**2. Permission-awareness** — The prompt includes which tools require user approval, and Claude is instructed to prefer read-only tools when uncertain and ask before destructive actions.

**3. Verification loop instructions** — Claude is instructed to run tests, re-read edited files, and check outputs. "Write a test, then make it pass" is a built-in pattern.

**4. Planning separation** — Plan mode (Shift+Tab twice) injects instructions that disable write tools, putting Claude into a read-only analysis mode where it produces a structured plan via ExitPlanMode when ready.

**5. CLAUDE.md injection** — Your CLAUDE.md is prepended near the top of the system context on every request, making it effectively a persistent extension of the system prompt.

---

## Session & State Management

| Mechanism | How it works |
|---|---|
| **Session files** | Local JSON files, each session has a UUID. Stores full conversation + tool I/O |
| **Checkpoints** | Before every file write, the harness snapshots the original. Press Esc×2 to rewind |
| **Auto memory** | Claude writes to MEMORY.md automatically when it learns project patterns |
| **Branch awareness** | Session tied to CWD; switch branches = Claude sees new files, same conversation |
| **Session forking** | --fork-session creates a new UUID with copied history — enables parallel exploration |
| **Subagent isolation** | Agent tool spawns a fresh context window; its full conversation never bloats yours |

---

## Extension Points

Claude Code has four layered extension mechanisms, in order of scope:

```
MCP Servers          ← Connect external APIs (GitHub, Slack, databases)
    │
Skills               ← Markdown-defined reusable workflows (your PLAN.md style)
    │
Hooks                ← Before/after any tool execution (formatters, blockers)
    │
Subagents            ← Delegated tasks in isolated context windows
```

MCP tool definitions load into the context window on every request (expensive). Skills load descriptions at session start but full content only on invocation. This is exactly the architecture you've been using with your PLAN.md / AGENTS.md two-file system — it maps directly to how Skills and subagents are designed to work.

For your OpenClaw / bug-triage pipeline work, the Agent tool + MCP servers (GitHub MCP, Slack MCP) is the native Claude Code pattern for what you're building.
