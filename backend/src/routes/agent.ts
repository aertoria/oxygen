/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { FastifyInstance } from 'fastify';
import websocketPlugin from '@fastify/websocket';
import { WebSocket } from 'ws';

import { AgentLoop, AgentEvent, EmitFn, ApprovalFn } from '../agent/agentLoop.js';
import { ToolDispatcher } from '../agent/tools/dispatcher.js';
import { CheckpointManager } from '../agent/checkpoint.js';
import { ContextBuilder } from '../agent/context.js';
import { SessionManager } from '../agent/session.js';
import {
	JsonRpcMessage,
	JsonRpcRequest,
	JsonRpcNotification,
	AgentMethods,
	AgentStartParams,
	AgentCancelParams,
	AgentApproveParams,
} from '../agent/protocol.js';
import { OxygenBackendConfig } from '../config.js';

// ─── WebSocket Agent Route ──────────────────────────────────────────────────────
//
// Exposes the agent loop over a bidirectional WebSocket using JSON-RPC.
//
// Client → Server:
//   agent/start    — start or resume an agent session
//   agent/cancel   — cancel the running loop
//   agent/approve  — approve or reject a tool call
//
// Server → Client:
//   agent/text, agent/toolCall, agent/toolResult,
//   agent/approvalRequest, agent/diff, agent/done, agent/error
//

export async function agentRoute(app: FastifyInstance, config: OxygenBackendConfig): Promise<void> {
	// Shared infrastructure (lives for the server's lifetime)
	const tools = new ToolDispatcher();
	const checkpoints = new CheckpointManager();
	const contextBuilder = new ContextBuilder();
	const sessions = new SessionManager();
	const agentLoop = new AgentLoop(tools, checkpoints, contextBuilder, sessions);

	await app.register(websocketPlugin);

	app.get('/v1/agent', { websocket: true }, (socket: WebSocket) => {
		console.log('[agent] WebSocket client connected');

		// Per-connection state: pending approval callbacks
		const pendingApprovals = new Map<string, (approved: boolean) => void>();

		// ─── Send a JSON-RPC notification to the client ───────────────
		function notify(method: string, params: unknown): void {
			const msg: JsonRpcNotification = { jsonrpc: '2.0', method, params };
			if (socket.readyState === WebSocket.OPEN) {
				socket.send(JSON.stringify(msg));
			}
		}

		// ─── Send a JSON-RPC response to the client ───────────────────
		function respond(id: string, result: unknown): void {
			if (socket.readyState === WebSocket.OPEN) {
				socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
			}
		}

		function respondError(id: string, code: number, message: string): void {
			if (socket.readyState === WebSocket.OPEN) {
				socket.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }));
			}
		}

		// ─── Event emitter: agent loop → client ──────────────────────
		const emit: EmitFn = (event: AgentEvent) => {
			const methodMap: Record<AgentEvent['type'], string> = {
				text: AgentMethods.Text,
				toolCall: AgentMethods.ToolCall,
				toolResult: AgentMethods.ToolResult,
				approvalRequest: AgentMethods.ApprovalRequest,
				diff: AgentMethods.Diff,
				done: AgentMethods.Done,
				error: AgentMethods.Error,
			};
			notify(methodMap[event.type], event.data);
		};

		// ─── Approval broker: agent loop asks client, client responds ─
		const requestApproval: ApprovalFn = (toolCallId, _tool, _args) => {
			return new Promise<boolean>((resolve) => {
				pendingApprovals.set(toolCallId, resolve);
				// The agent loop already emitted an approvalRequest event.
				// We wait here until the client sends agent/approve.

				// Safety timeout: auto-reject after 5 minutes of no response
				setTimeout(() => {
					if (pendingApprovals.has(toolCallId)) {
						pendingApprovals.delete(toolCallId);
						resolve(false);
					}
				}, 5 * 60 * 1000);
			});
		};

		// ─── Handle incoming messages from the client ─────────────────
		socket.on('message', async (data: Buffer | string) => {
			let msg: JsonRpcMessage;
			try {
				msg = JSON.parse(typeof data === 'string' ? data : data.toString()) as JsonRpcMessage;
			} catch {
				return; // ignore malformed messages
			}

			// Only handle requests (have 'id' and 'method')
			if (!Object.prototype.hasOwnProperty.call(msg, 'method')) {
				return;
			}

			const request = msg as JsonRpcRequest;

			switch (request.method) {
				case AgentMethods.Start: {
					const params = request.params as AgentStartParams;
					if (!params?.message || !params?.workspacePath) {
						respondError(request.id, -32602, 'message and workspacePath are required');
						return;
					}

					// Resolve the API key for the agent
					const apiKey = config.apiKeys.anthropic;
					if (!apiKey) {
						respondError(request.id, -32000, 'Anthropic API key not configured');
						return;
					}

					// Create or resume session
					let session;
					if (params.sessionId) {
						session = sessions.get(params.sessionId) || await sessions.load(params.sessionId);
					}
					if (!session) {
						session = sessions.create(params.workspacePath, params.context);
					}

					// Update context if provided
					if (params.context) {
						session.context = params.context;
					}

					// Add user message to session
					session.cancelled = false;
					sessions.addMessage(session.id, {
						role: 'user',
						content: params.message,
					});

					// Respond with session ID immediately
					respond(request.id, { sessionId: session.id });

					// Run the agent loop asynchronously
					agentLoop.run(
						session,
						apiKey,
						config.defaultModel,
						emit,
						requestApproval,
					).catch(err => {
						emit({
							type: 'error',
							data: { sessionId: session.id, error: String(err) },
						});
					});
					break;
				}

				case AgentMethods.Cancel: {
					const params = request.params as AgentCancelParams;
					if (params?.sessionId) {
						sessions.cancel(params.sessionId);
					}
					respond(request.id, { ok: true });
					break;
				}

				case AgentMethods.Approve: {
					const params = request.params as AgentApproveParams;
					if (!params?.toolCallId) {
						respondError(request.id, -32602, 'toolCallId is required');
						return;
					}

					const resolver = pendingApprovals.get(params.toolCallId);
					if (resolver) {
						pendingApprovals.delete(params.toolCallId);
						resolver(params.approved ?? false);
					}
					respond(request.id, { ok: true });
					break;
				}

				default:
					respondError(request.id, -32601, `Unknown method: ${request.method}`);
			}
		});

		socket.on('close', () => {
			console.log('[agent] WebSocket client disconnected');
			// Reject all pending approvals
			for (const [, resolver] of pendingApprovals) {
				resolver(false);
			}
			pendingApprovals.clear();
		});

		socket.on('error', (err) => {
			console.error('[agent] WebSocket error:', err);
		});
	});
}
