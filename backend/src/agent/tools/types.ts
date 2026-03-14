/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// ─── Permission Tiers ───────────────────────────────────────────────────────────
//
// Following Claude Code's model:
//   - 'none'     → auto-approved (read-only tools like Read, Glob, Grep)
//   - 'required' → must ask the IDE client for approval before executing
//

export type PermissionLevel = 'none' | 'required';

// ─── Tool Definition ────────────────────────────────────────────────────────────
//
// Each tool has a schema (sent to the LLM as a function definition) and an
// executor (runs locally when the LLM calls the tool).
//

export interface ToolDefinition {
	/** Unique tool name, sent to the LLM */
	name: string;

	/** Human-readable description for the LLM */
	description: string;

	/** JSON Schema for the tool's input parameters */
	inputSchema: Record<string, unknown>;

	/** Whether this tool needs user approval before execution */
	permission: PermissionLevel;
}

// ─── Tool Execution ─────────────────────────────────────────────────────────────

export interface ToolExecutionContext {
	/** Absolute path to the workspace root */
	workspacePath: string;

	/** Unique ID for this specific tool invocation */
	toolCallId: string;
}

export interface ToolResult {
	/** The output to feed back into the LLM's context */
	output: string;

	/** Whether the tool execution failed */
	isError: boolean;
}

export interface ToolExecutor {
	/** Must match the corresponding ToolDefinition.name */
	readonly name: string;

	/** Execute the tool and return a result */
	execute(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolResult>;
}
