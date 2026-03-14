/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { readFile } from 'fs/promises';
import { join } from 'path';
import { WorkspaceContext } from './protocol.js';
import { ToolDefinition } from './tools/types.js';

// ─── Context Manager ────────────────────────────────────────────────────────────
//
// Builds the full context window for each LLM call:
//   1. System prompt (role, capabilities, safety)
//   2. OXYGEN.md project rules (like CLAUDE.md)
//   3. Workspace context (open files, git status)
//   4. Tool definitions
//   5. Conversation history (with auto-compaction)
//

// ─── Message Types ──────────────────────────────────────────────────────────────

export interface ConversationMessage {
	role: 'user' | 'assistant';
	content: string | ContentBlock[];
}

export interface ContentBlock {
	type: 'text' | 'tool_use' | 'tool_result';
	text?: string;
	id?: string;
	name?: string;
	input?: Record<string, unknown>;
	tool_use_id?: string;
	content?: string;
	is_error?: boolean;
}

// ─── Estimated Token Counting ───────────────────────────────────────────────────
//
// Rough estimate: ~4 chars per token. Not exact, but sufficient for compaction
// decisions. A proper tokenizer could be added later.
//

function estimateTokens(text: string): number {
	return Math.ceil(text.length / 4);
}

function messageTokens(msg: ConversationMessage): number {
	if (typeof msg.content === 'string') {
		return estimateTokens(msg.content);
	}
	return msg.content.reduce((sum, block) => {
		const text = block.text || block.content || JSON.stringify(block.input || {});
		return sum + estimateTokens(text);
	}, 0);
}

// ─── System Prompt ──────────────────────────────────────────────────────────────

function buildSystemPrompt(workspaceContext?: WorkspaceContext): string {
	const parts: string[] = [];

	parts.push(`You are Oxygen, an autonomous coding agent. You operate inside the user's IDE and have direct access to their workspace through tools.

## Core Behavior

- You are an AGENT, not a chatbot. Use tools to gather information, make changes, and verify your work.
- Always verify your changes by re-reading edited files or running tests.
- Prefer read-only tools (Read, Glob, Grep) when exploring. Use write tools (Write, Edit, Bash) only when you have a clear plan.
- When uncertain, ask the user via a text response rather than guessing.

## Tool Use Guidelines

- **Read**: Read file contents. Use offset/limit for large files.
- **Write**: Create or overwrite entire files. Use for new files.
- **Edit**: Targeted find-and-replace. Preferred for modifying existing files — safer than Write.
- **Bash**: Run shell commands. Use for tests, git, installs, builds.
- **Glob**: Find files by pattern. Use to discover project structure.
- **Grep**: Search file contents by regex. Use to find usages, definitions, patterns.

## Safety Rules

- Never execute destructive commands (rm -rf, format disk, etc.) without explicit user approval.
- Stay within the workspace boundary. Do not access files outside the project.
- For Write and Edit tools: the system will checkpoint files before modification so changes can be rolled back.

## Response Style

- Be concise and direct.
- When making code changes, explain what you're doing briefly, then use tools.
- After completing a task, summarize what was done.`);

	// Workspace context
	if (workspaceContext) {
		const contextParts: string[] = ['## Current Workspace Context'];

		if (workspaceContext.activeFile) {
			contextParts.push(`Active file: ${workspaceContext.activeFile}`);
		}
		if (workspaceContext.cursorLine) {
			contextParts.push(`Cursor line: ${workspaceContext.cursorLine}`);
		}
		if (workspaceContext.selectedText) {
			contextParts.push(`Selected text:\n\`\`\`\n${workspaceContext.selectedText}\n\`\`\``);
		}
		if (workspaceContext.openFiles && workspaceContext.openFiles.length > 0) {
			contextParts.push(`Open files: ${workspaceContext.openFiles.join(', ')}`);
		}
		if (workspaceContext.gitBranch) {
			contextParts.push(`Git branch: ${workspaceContext.gitBranch}`);
		}
		if (workspaceContext.gitStatus) {
			contextParts.push(`Git status:\n${workspaceContext.gitStatus}`);
		}

		if (contextParts.length > 1) {
			parts.push(contextParts.join('\n'));
		}
	}

	return parts.join('\n\n');
}

// ─── OXYGEN.md Loader ───────────────────────────────────────────────────────────

async function loadProjectRules(workspacePath: string): Promise<string | null> {
	const candidates = ['OXYGEN.md', '.oxygen/rules.md', 'AGENTS.md'];

	for (const filename of candidates) {
		try {
			const content = await readFile(join(workspacePath, filename), 'utf-8');
			return content;
		} catch {
			continue;
		}
	}

	return null;
}

// ─── Context Builder ────────────────────────────────────────────────────────────

export class ContextBuilder {
	private readonly maxContextTokens: number;

	constructor(maxContextTokens = 180_000) {
		this.maxContextTokens = maxContextTokens;
	}

	/**
	 * Build the full system prompt including project rules.
	 */
	async buildSystemPrompt(
		workspacePath: string,
		workspaceContext?: WorkspaceContext,
	): Promise<string> {
		const base = buildSystemPrompt(workspaceContext);
		const rules = await loadProjectRules(workspacePath);

		if (rules) {
			return `${base}\n\n## Project Rules (from OXYGEN.md)\n\n${rules}`;
		}

		return base;
	}

	/**
	 * Format tool definitions into the schema format expected by LLM providers.
	 */
	formatToolsForProvider(tools: ToolDefinition[], provider: string): unknown[] {
		if (provider === 'anthropic') {
			return tools.map(t => ({
				name: t.name,
				description: t.description,
				input_schema: t.inputSchema,
			}));
		}

		// OpenAI / Google function calling format
		return tools.map(t => ({
			type: 'function',
			function: {
				name: t.name,
				description: t.description,
				parameters: t.inputSchema,
			},
		}));
	}

	/**
	 * Compact conversation history to fit within the context window.
	 *
	 * Strategy (following Claude Code's approach):
	 *   1. Drop tool_result content from oldest messages first
	 *   2. Summarize old conversation turns
	 *   3. Always preserve the most recent messages intact
	 */
	compactHistory(messages: ConversationMessage[]): ConversationMessage[] {
		const totalTokens = messages.reduce((sum, m) => sum + messageTokens(m), 0);

		// If we're under 70% capacity, no compaction needed
		if (totalTokens < this.maxContextTokens * 0.7) {
			return messages;
		}

		const compacted = [...messages];

		// Phase 1: Truncate tool_result content in older messages (keep last 10 messages intact)
		const preserveCount = Math.min(10, compacted.length);
		const cutoff = compacted.length - preserveCount;

		for (let i = 0; i < cutoff; i++) {
			const msg = compacted[i];
			if (Array.isArray(msg.content)) {
				compacted[i] = {
					...msg,
					content: msg.content.map(block => {
						if (block.type === 'tool_result' && block.content && block.content.length > 500) {
							return {
								...block,
								content: block.content.slice(0, 500) + '\n... (truncated for context)',
							};
						}
						return block;
					}),
				};
			}
		}

		// Phase 2: If still over budget, drop the oldest messages entirely
		const newTotal = compacted.reduce((sum, m) => sum + messageTokens(m), 0);
		if (newTotal > this.maxContextTokens * 0.85) {
			// Keep at least the last 6 messages
			const minKeep = Math.min(6, compacted.length);
			const dropCount = Math.max(0, compacted.length - minKeep);
			if (dropCount > 0) {
				const summary: ConversationMessage = {
					role: 'user',
					content: `[System: ${dropCount} earlier messages were compacted to save context. The conversation continues from here.]`,
				};
				return [summary, ...compacted.slice(dropCount)];
			}
		}

		return compacted;
	}
}
