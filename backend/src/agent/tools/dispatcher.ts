/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ToolDefinition, ToolExecutor, ToolExecutionContext, ToolResult } from './types.js';
import { ReadTool, ReadToolDefinition } from './readTool.js';
import { WriteTool, WriteToolDefinition } from './writeTool.js';
import { EditTool, EditToolDefinition } from './editTool.js';
import { BashTool, BashToolDefinition } from './bashTool.js';
import { GlobTool, GlobToolDefinition } from './globTool.js';
import { GrepTool, GrepToolDefinition } from './grepTool.js';

// ─── Tool Dispatcher ────────────────────────────────────────────────────────────
//
// Central registry of all tools. Provides:
//   - Tool definitions (schemas sent to the LLM)
//   - Tool execution (called when the LLM invokes a tool)
//   - Permission checking (does this tool need user approval?)
//

export class ToolDispatcher {
	private readonly executors = new Map<string, ToolExecutor>();
	private readonly definitions = new Map<string, ToolDefinition>();

	constructor() {
		this.register(ReadToolDefinition, new ReadTool());
		this.register(WriteToolDefinition, new WriteTool());
		this.register(EditToolDefinition, new EditTool());
		this.register(BashToolDefinition, new BashTool());
		this.register(GlobToolDefinition, new GlobTool());
		this.register(GrepToolDefinition, new GrepTool());
	}

	private register(definition: ToolDefinition, executor: ToolExecutor): void {
		this.definitions.set(definition.name, definition);
		this.executors.set(executor.name, executor);
	}

	// ─── Public API ───────────────────────────────────────────────────────────

	/** Get all tool definitions to send to the LLM */
	getDefinitions(): ToolDefinition[] {
		return Array.from(this.definitions.values());
	}

	/** Check if a tool requires user approval */
	requiresApproval(toolName: string): boolean {
		const def = this.definitions.get(toolName);
		return def?.permission === 'required';
	}

	/** Execute a tool by name */
	async execute(
		toolName: string,
		args: Record<string, unknown>,
		ctx: ToolExecutionContext,
	): Promise<ToolResult> {
		const executor = this.executors.get(toolName);
		if (!executor) {
			return {
				output: `Error: unknown tool "${toolName}". Available: ${this.listToolNames().join(', ')}`,
				isError: true,
			};
		}

		return executor.execute(args, ctx);
	}

	/** List all registered tool names */
	listToolNames(): string[] {
		return Array.from(this.executors.keys());
	}
}
