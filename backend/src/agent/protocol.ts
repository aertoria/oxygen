/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// ─── JSON-RPC Base ──────────────────────────────────────────────────────────────

export interface JsonRpcRequest {
	jsonrpc: '2.0';
	id: string;
	method: string;
	params?: unknown;
}

export interface JsonRpcResponse {
	jsonrpc: '2.0';
	id: string;
	result?: unknown;
	error?: { code: number; message: string; data?: unknown };
}

export interface JsonRpcNotification {
	jsonrpc: '2.0';
	method: string;
	params?: unknown;
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcResponse | JsonRpcNotification;

// ─── IDE → Backend (Client Requests) ────────────────────────────────────────────

export interface AgentStartParams {
	sessionId?: string;           // omit to create new session
	message: string;
	workspacePath: string;
	context?: WorkspaceContext;
}

export interface AgentCancelParams {
	sessionId: string;
}

export interface AgentApproveParams {
	sessionId: string;
	toolCallId: string;
	approved: boolean;
}

export interface AgentInjectParams {
	sessionId: string;
	message: string;
}

// ─── Backend → IDE (Server Notifications) ───────────────────────────────────────

export interface AgentTextEvent {
	sessionId: string;
	content: string;
}

export interface AgentToolCallEvent {
	sessionId: string;
	toolCallId: string;
	tool: string;
	args: Record<string, unknown>;
}

export interface AgentToolResultEvent {
	sessionId: string;
	toolCallId: string;
	tool: string;
	result: string;
	isError: boolean;
}

export interface AgentApprovalRequestEvent {
	sessionId: string;
	toolCallId: string;
	tool: string;
	args: Record<string, unknown>;
	description: string;
}

export interface AgentDiffEvent {
	sessionId: string;
	filePath: string;
	diff: string;
}

export interface AgentDoneEvent {
	sessionId: string;
	summary?: string;
}

export interface AgentErrorEvent {
	sessionId: string;
	error: string;
}

// ─── Workspace Context (sent by IDE with each request) ──────────────────────────

export interface WorkspaceContext {
	openFiles?: string[];
	activeFile?: string;
	cursorLine?: number;
	selectedText?: string;
	gitBranch?: string;
	gitStatus?: string;
}

// ─── Protocol Method Names ──────────────────────────────────────────────────────

export const AgentMethods = {
	// IDE → Backend
	Start:    'agent/start',
	Cancel:   'agent/cancel',
	Approve:  'agent/approve',
	Inject:   'agent/inject',

	// Backend → IDE
	Text:            'agent/text',
	ToolCall:        'agent/toolCall',
	ToolResult:      'agent/toolResult',
	ApprovalRequest: 'agent/approvalRequest',
	Diff:            'agent/diff',
	Done:            'agent/done',
	Error:           'agent/error',
} as const;
