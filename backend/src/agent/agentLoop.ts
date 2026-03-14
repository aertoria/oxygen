/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import Anthropic from '@anthropic-ai/sdk';
import { resolve, join } from 'path';

import { ToolDispatcher } from './tools/dispatcher.js';
import { CheckpointManager } from './checkpoint.js';
import { ContextBuilder, ConversationMessage, ContentBlock } from './context.js';
import { SessionManager, AgentSession } from './session.js';
import {
	AgentTextEvent,
	AgentToolCallEvent,
	AgentToolResultEvent,
	AgentApprovalRequestEvent,
	AgentDiffEvent,
	AgentDoneEvent,
	AgentErrorEvent,
	WorkspaceContext,
} from './protocol.js';

// ─── Agent Loop Engine ──────────────────────────────────────────────────────────
//
// The agentic harness that drives the Gather → Act → Verify cycle:
//
//   1. Build context (system prompt + tools + conversation history)
//   2. Call the LLM with tool definitions
//   3. If LLM returns tool_use → execute tool → append result → go to step 2
//   4. If LLM returns text only → emit to client → done
//
// The loop supports:
//   - Streaming text to the client as it arrives
//   - Asking the client for approval before executing dangerous tools
//   - Checkpointing files before mutations
//   - Cancellation mid-loop
//   - Context compaction when the conversation grows too long
//

// ─── Types ──────────────────────────────────────────────────────────────────────

export type AgentEvent =
	| { type: 'text'; data: AgentTextEvent }
	| { type: 'toolCall'; data: AgentToolCallEvent }
	| { type: 'toolResult'; data: AgentToolResultEvent }
	| { type: 'approvalRequest'; data: AgentApprovalRequestEvent }
	| { type: 'diff'; data: AgentDiffEvent }
	| { type: 'done'; data: AgentDoneEvent }
	| { type: 'error'; data: AgentErrorEvent };

export type EmitFn = (event: AgentEvent) => void;
export type ApprovalFn = (toolCallId: string, tool: string, args: Record<string, unknown>) => Promise<boolean>;

// ─── Constants ──────────────────────────────────────────────────────────────────

const MAX_LOOP_ITERATIONS = 50;       // Safety limit to prevent infinite loops
const DEFAULT_MODEL = 'claude-sonnet-4-20250514';
const DEFAULT_MAX_TOKENS = 8192;

// ─── Agent Loop Class ───────────────────────────────────────────────────────────

export class AgentLoop {
	private readonly tools: ToolDispatcher;
	private readonly checkpoints: CheckpointManager;
	private readonly contextBuilder: ContextBuilder;
	private readonly sessions: SessionManager;

	constructor(
		tools: ToolDispatcher,
		checkpoints: CheckpointManager,
		contextBuilder: ContextBuilder,
		sessions: SessionManager,
	) {
		this.tools = tools;
		this.checkpoints = checkpoints;
		this.contextBuilder = contextBuilder;
		this.sessions = sessions;
	}

	/**
	 * Run the full agentic loop for a user message.
	 *
	 * @param session   - The active session
	 * @param apiKey    - Anthropic API key
	 * @param model     - Model to use
	 * @param emit      - Callback to stream events to the client
	 * @param approve   - Callback to request user approval for dangerous tools
	 */
	async run(
		session: AgentSession,
		apiKey: string,
		model: string = DEFAULT_MODEL,
		emit: EmitFn,
		approve: ApprovalFn,
	): Promise<void> {
		const client = new Anthropic({ apiKey });
		const sessionId = session.id;

		try {
			// Build system prompt with workspace context and project rules
			const systemPrompt = await this.contextBuilder.buildSystemPrompt(
				session.workspacePath,
				session.context,
			);

			// Format tool definitions for Anthropic
			const toolDefs = this.contextBuilder.formatToolsForProvider(
				this.tools.getDefinitions(),
				'anthropic',
			) as Anthropic.Tool[];

			// ─── Agentic Loop ─────────────────────────────────────────────
			for (let iteration = 0; iteration < MAX_LOOP_ITERATIONS; iteration++) {
				if (session.cancelled) {
					emit({ type: 'done', data: { sessionId, summary: 'Cancelled by user' } });
					return;
				}

				// Compact history if context is getting large
				const compacted = this.contextBuilder.compactHistory(session.messages);

				// Convert our internal messages to Anthropic format
				const anthropicMessages = this.toAnthropicMessages(compacted);

				// Call the LLM
				const response = await client.messages.create({
					model: model || DEFAULT_MODEL,
					max_tokens: DEFAULT_MAX_TOKENS,
					system: systemPrompt,
					tools: toolDefs,
					messages: anthropicMessages,
				});

				// Process the response content blocks
				const assistantContent: ContentBlock[] = [];
				const toolResultBlocks: ContentBlock[] = [];
				let hasToolUse = false;

				for (const block of response.content) {
					if (block.type === 'text') {
						emit({
							type: 'text',
							data: { sessionId, content: block.text },
						});
						assistantContent.push({ type: 'text', text: block.text });

					} else if (block.type === 'tool_use') {
						hasToolUse = true;
						const toolCallId = block.id;
						const toolName = block.name;
						const toolArgs = block.input as Record<string, unknown>;

						// Notify client about the tool call
						emit({
							type: 'toolCall',
							data: { sessionId, toolCallId, tool: toolName, args: toolArgs },
						});

						assistantContent.push({
							type: 'tool_use',
							id: toolCallId,
							name: toolName,
							input: toolArgs,
						});

						// Check if tool needs approval
						let approved = true;
						if (this.tools.requiresApproval(toolName)) {
							emit({
								type: 'approvalRequest',
								data: {
									sessionId,
									toolCallId,
									tool: toolName,
									args: toolArgs,
									description: describeToolCall(toolName, toolArgs),
								},
							});
							approved = await approve(toolCallId, toolName, toolArgs);
						}

						if (!approved) {
							emit({
								type: 'toolResult',
								data: { sessionId, toolCallId, tool: toolName, result: 'Rejected by user', isError: true },
							});
							toolResultBlocks.push({
								type: 'tool_result',
								tool_use_id: toolCallId,
								content: 'Tool execution was rejected by the user.',
								is_error: true,
							});
							continue;
						}

						// Checkpoint before write/edit operations
						if (toolName === 'Write' || toolName === 'Edit') {
							const filePath = toolArgs.file_path as string;
							if (filePath) {
								const absolutePath = resolve(join(session.workspacePath, filePath));
								await this.checkpoints.snapshot(sessionId, absolutePath);
							}
						}

						// Execute the tool (once — result cached in toolResultBlocks)
						const result = await this.tools.execute(toolName, toolArgs, {
							workspacePath: session.workspacePath,
							toolCallId,
						});

						emit({
							type: 'toolResult',
							data: { sessionId, toolCallId, tool: toolName, result: result.output, isError: result.isError },
						});

						// Emit diff event for Edit tool
						if (toolName === 'Edit' && !result.isError) {
							emit({
								type: 'diff',
								data: { sessionId, filePath: toolArgs.file_path as string, diff: result.output },
							});
						}

						// Cache the result for the conversation history
						toolResultBlocks.push({
							type: 'tool_result',
							tool_use_id: toolCallId,
							content: result.output,
							is_error: result.isError,
						});
					}
				}

				// Add assistant message + tool results to session history
				session.messages.push({ role: 'assistant', content: assistantContent });

				if (hasToolUse && toolResultBlocks.length > 0) {
					session.messages.push({ role: 'user', content: toolResultBlocks });
					await this.sessions.save(sessionId);
					continue; // Loop back — LLM will process tool results
				}

				// No tool use — the LLM is done
				await this.sessions.save(sessionId);
				emit({ type: 'done', data: { sessionId } });
				return;
			}

			// If we hit the iteration limit
			emit({
				type: 'error',
				data: { sessionId, error: `Agent loop exceeded ${MAX_LOOP_ITERATIONS} iterations` },
			});
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			emit({ type: 'error', data: { sessionId, error: message } });
		}
	}

	// ─── Anthropic Message Conversion ─────────────────────────────────────────

	private toAnthropicMessages(messages: ConversationMessage[]): Anthropic.MessageParam[] {
		return messages.map(msg => {
			if (typeof msg.content === 'string') {
				return { role: msg.role, content: msg.content };
			}

			// Convert ContentBlock[] to Anthropic's content block format
			const blocks: Anthropic.ContentBlockParam[] = msg.content.map(block => {
				if (block.type === 'text') {
					return { type: 'text' as const, text: block.text || '' };
				}
				if (block.type === 'tool_use') {
					return {
						type: 'tool_use' as const,
						id: block.id || '',
						name: block.name || '',
						input: block.input || {},
					};
				}
				if (block.type === 'tool_result') {
					return {
						type: 'tool_result' as const,
						tool_use_id: block.tool_use_id || '',
						content: block.content || '',
						is_error: block.is_error || false,
					};
				}
				return { type: 'text' as const, text: '' };
			});

			return { role: msg.role, content: blocks };
		}) as Anthropic.MessageParam[];
	}
}

// ─── Helpers ────────────────────────────────────────────────────────────────────

function describeToolCall(tool: string, args: Record<string, unknown>): string {
	switch (tool) {
		case 'Write':
			return `Write to file: ${args.file_path}`;
		case 'Edit':
			return `Edit file: ${args.file_path}`;
		case 'Bash':
			return `Run command: ${args.command}`;
		default:
			return `Execute ${tool}`;
	}
}
